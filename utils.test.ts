import * as cheerio from "cheerio";
import { readFileSync } from "fs";
import { RRule } from "rrule";
import { describe, expect, it } from "vitest";
import {
  dwkRanks,
  getAgeAndRankFromClassName,
  getRankRangeFromBeltColors,
  getRRuleWeekdaysByFullDanishName,
  jkaRanks,
  ogkkRanks,
  parseClassesSchedulesTree,
  parseHoldsportActivities,
  parseKlubmodulTeamPlan,
  renderClasses,
  renderTextTree,
  safeParseTimeRange,
  skifRanks,
} from "./utils";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf-8");

describe("renderTextTree", () => {
  it("should render a simple HTML string to nested lines", () => {
    const html = "<div><p>Hello</p><p>World</p></div>";
    expect(renderTextTree(html)).toEqual(["Hello", "World"]);
  });
  it("should keep inline elements on the same line", () => {
    const html = "<div><p>Hello <span>World <em>!</em></span></p></div>";
    expect(renderTextTree(html)).toEqual(["Hello World !"]);
  });
  it("should not split words across inline elements", () => {
    const html =
      "<p><strong>Begyndere og ø</strong><span><strong>vede</strong></span></p>";
    expect(renderTextTree(html)).toEqual(["Begyndere og øvede"]);
  });
  it("should split lines on <br>", () => {
    const html =
      "<p><strong>Kamptræning</strong><br />\n<span>18:00-20:00</span></p>";
    expect(renderTextTree(html)).toEqual(["Kamptræning", "18:00-20:00"]);
  });
  it("should nest block elements", () => {
    const html =
      "<div><div>Mandag:&nbsp;</div><div><p>Børnehold<br>16:30</p><p>Øvede<br>17:45</p></div></div>";
    expect(renderTextTree(html)).toEqual([
      "Mandag:",
      [
        ["Børnehold", "16:30"],
        ["Øvede", "17:45"],
      ],
    ]);
  });
  it("should flatten single nested arrays", () => {
    expect(renderTextTree("<div><p>Hello</p></div>")).toEqual(["Hello"]);
  });
  it("should return an empty array for empty content", () => {
    expect(renderTextTree("<div><p> </p></div>")).toEqual([]);
  });
  it("should handle multiple cheerio selections", () => {
    const $ = cheerio.load("<div><p>Hello</p><p>World</p></div>");
    expect(renderTextTree($("p"))).toEqual(["Hello", "World"]);
  });
  it("should handle frederiksberg-karateskole HTML structure", async () => {
    const fk$ = cheerio.load(fixture("frederiksbergkarateskole.dk.html"))(
      "#main",
    );
    const result = renderTextTree(fk$);

    expect(result).toEqual([
      "Træningstider",
      [
        [
          "Mandag:",
          [
            ["Børnehold", "16:30–17:30"],
            ["Begynder og øvede", "17:45–19:45"],
          ],
        ],
        ["Tirsdag:", "Ingen træning"],
        ["Onsdag:", ["Begyndere og øvede", "17:30–19:30"]],
        ["Torsdag:", ["Kamptræning", "18:00-20:00"]],
        [
          "Fredag:",
          [
            ["Teknisk træning for alle", "17:00-18:15"],
            "(Selvtræning, instruktør ikke garanteret)",
          ],
        ],
        ["Lørdag:", "Lukket"],
      ],
    ]);
  });
});
describe("getRankRangeFromBeltColors", () => {
  it.each([
    ["Gul", { min: -9, max: -8 }],
    ["GRØN- BLÅ – BRUN", { min: -7, max: -1 }],
    ["SORT", { min: -0.5, max: 0 }],
    ["Gult bælte", { min: -9, max: -8 }],
    ["Brune og sortbælter", { min: -3, max: 0 }],
    ["Hvid", { min: -10, max: -9.5 }],
    ["Begynder", null],
    ["Rødovre", null],
  ])("%s", (className, expected) => {
    expect(getRankRangeFromBeltColors(className, ogkkRanks)).toEqual(expected);
  });
});

describe("getRankRangeFromBeltColors with DWK belts", () => {
  it.each([
    // "And up" runs to the top of the scale
    ["Stævnetræning KUN fra gult bælte og opefter", { min: -7, max: 0 }],
    // 9. and 8. kyu are white belts with yellow tips
    ["Hvidt bælte", { min: -10.5, max: -8 }],
  ])("%s", (className, expected) => {
    expect(getRankRangeFromBeltColors(className, dwkRanks)).toEqual(expected);
  });
});

describe("getRankRangeFromBeltColors with JKA belts", () => {
  it.each([
    // Every grade but the white belts
    ["Farvede bælter", { min: -9, max: 0 }],
    // …and the white belts too, with beginners
    ["Farvede bælter unge og begynder voksne", { min: -10.5, max: 0 }],
    ["Sortbælte træning", { min: 0, max: 0 }],
  ])("%s", (className, expected) => {
    expect(getRankRangeFromBeltColors(className, jkaRanks)).toEqual(expected);
  });
});

describe("getRankRangeFromBeltColors with SKIF belts", () => {
  it.each([
    [
      "Begynder/Let øvede: (+12år/Voksne, Hvid-grøn bælter)",
      { min: -10.5, max: -6 },
    ],
    ["Brun/Sort-bælter Voksne/Børn", { min: -3, max: 0 }],
  ])("%s", (className, expected) => {
    expect(getRankRangeFromBeltColors(className, skifRanks)).toEqual(expected);
  });
});

describe("parseClassesSchedulesTree", async () => {
  it("should handle frederiksberg-karateskole HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("frederiksbergkarateskole.dk.html")),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(parsedSchedules).toEqual([
      {
        className: "Børnehold",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:30:00.000Z"),
        nextEnd: new Date("2026-11-30T16:30:00.000Z"),
        rankRange: { min: null, max: -11 },
        ageRange: { min: null, max: null },
      },
      {
        className: "Begynder og øvede",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:45:00.000Z"),
        nextEnd: new Date("2026-11-30T18:45:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "Begyndere og øvede",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "Kamptræning",
        type: "kamp",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "Teknisk træning for alle",
        type: null,
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:15:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
    ]);
  });

  it("should handle kakushin.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("kakushin.dk.html")),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(parsedSchedules).toEqual([
      {
        className: "Børn",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        rankRange: { min: null, max: -11 },
        ageRange: { min: null, max: null },
      },
      {
        className: "Voksne",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "Børn",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        rankRange: { min: null, max: -11 },
        ageRange: { min: null, max: null },
      },
      {
        className: "Voksne",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "Kamptræning",
        type: "kamp",
        weekday: "SU",
        nextStart: new Date("2026-12-06T09:00:00.000Z"),
        nextEnd: new Date("2026-12-06T11:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
    ]);
  });

  it("should handle bskarate.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("bskarate.dk.html")),
      new Date("2026-11-27T00:30:00.000Z"),
    );
    expect(parsedSchedules).toEqual([
      {
        className: "Børn 4 – 10 år",
        type: null,
        nextStart: new Date("2026-11-29T09:00:00.000Z"),
        nextEnd: new Date("2026-11-29T10:15:00.000Z"),
        rankRange: { min: null, max: -11 },
        ageRange: { min: 4, max: 10 },
        weekday: "SU",
      },
      {
        className: "Begynder – 9. kyu",
        type: null,
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        rankRange: { min: -10.5, max: -9 },
        ageRange: { min: null, max: null },
        weekday: "MO",
      },
      {
        className: "Begynder – 9. kyu",
        type: null,
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        rankRange: { min: -10.5, max: -9 },
        ageRange: { min: null, max: null },
        weekday: "WE",
      },
      {
        className: "Øvet (8. kyu og op)",
        type: null,
        nextStart: new Date("2026-11-30T18:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        rankRange: { min: -8, max: null },
        ageRange: { min: null, max: null },
        weekday: "MO",
      },
      {
        className: "Øvet (8. kyu og op)",
        type: null,
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:30:00.000Z"),
        rankRange: { min: -8, max: null },
        ageRange: { min: null, max: null },
        weekday: "WE",
      },
      {
        className: "Kamptræning for alle",
        type: "kamp",
        nextStart: new Date("2026-11-27T16:30:00.000Z"),
        nextEnd: new Date("2026-11-27T18:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
        weekday: "FR",
      },
    ]);
  });
  it("should handle farumkyokushin.dk HTML", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("farumkyokushin.dk.html")),
      new Date("2026-11-27T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Karate Kids (øvede)",
        type: null,
        nextStart: new Date("2026-11-28T09:00:00.000Z"),
        nextEnd: new Date("2026-11-28T10:30:00.000Z"),
        rankRange: { min: null, max: -21 },
        ageRange: { min: 6, max: 8 },
        weekday: "SA",
      },
      {
        className: "Minimum 10. kyu (til og med 14 år og min. 10. kyu)",
        type: null,
        weekday: "SA",
        nextStart: new Date("2026-11-28T10:30:00.000Z"),
        nextEnd: new Date("2026-11-28T12:00:00.000Z"),
        rankRange: { min: -10, max: null },
        ageRange: { min: null, max: 14 },
      },
      {
        className: "Mini Bushi",
        type: null,
        weekday: "SU",
        nextStart: new Date("2026-11-29T08:00:00.000Z"),
        nextEnd: new Date("2026-11-29T09:00:00.000Z"),
        rankRange: { min: null, max: -21 },
        ageRange: { min: 3, max: 5 },
      },
      {
        className: "Åbent katahold (fra 15 år og op, alle grader)",
        type: "kata",
        weekday: "SU",
        nextStart: new Date("2026-11-29T09:00:00.000Z"),
        nextEnd: new Date("2026-11-29T10:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: 15, max: null },
      },
      {
        className: "Kamptræning (min. 10. kyu)",
        type: "kamp",
        weekday: "SU",
        nextStart: new Date("2026-11-29T10:00:00.000Z"),
        nextEnd: new Date("2026-11-29T11:30:00.000Z"),
        rankRange: { min: -10, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "SSS-træning (styrke, Stamina og Stræk)",
        type: null,
        weekday: "SU",
        nextStart: new Date("2026-11-29T11:30:00.000Z"),
        nextEnd: new Date("2026-11-29T12:00:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "9. kyu (fra 15 år) samt 8. og 7. kyu (alle aldre)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        rankRange: { min: -9, max: -7 },
        ageRange: { min: null, max: null },
      },
      {
        className: "6., 5., 4. og 3. kyu (alle aldre)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        rankRange: { min: -6, max: -3 },
        ageRange: { min: null, max: null },
      },
      {
        className: "Begyndere og letøvede",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:15:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "2. kyu og højere (fra 15 år og op)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:15:00.000Z"),
        nextEnd: new Date("2026-12-01T18:45:00.000Z"),
        rankRange: { min: -2, max: null },
        ageRange: { min: 15, max: null },
      },
      {
        className: "Kobudo (minimum 15 år og 6. kyu)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T19:00:00.000Z"),
        nextEnd: new Date("2026-12-01T20:15:00.000Z"),
        rankRange: { min: -6, max: null },
        ageRange: { min: 15, max: null },
      },
      {
        className: "Børn og unge (til og med 14 år og min. 10. kyu)",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:30:00.000Z"),
        nextEnd: new Date("2026-12-02T16:45:00.000Z"),
        rankRange: { min: -10, max: null },
        ageRange: { min: null, max: 14 },
      },
      {
        className: "Begyndere og letøvede",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:15:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: null, max: null },
      },
      {
        className: "Fællestræning (fra 15 år og op, alle grader)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:15:00.000Z"),
        nextEnd: new Date("2026-12-03T18:45:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: 15, max: null },
      },
    ]);
  });
  it("should handle kenzoku-karate.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("kenzoku-karate.dk.html")),
      new Date("2026-11-27T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual(
      [
        {
          className: "Børnehold",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T16:00:00.000Z"),
          nextEnd: new Date("2026-11-30T17:00:00.000Z"),
          rankRange: { min: null, max: -11 },
          ageRange: { min: 10, max: 13 },
        },
        {
          className: "For alle",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T17:30:00.000Z"),
          nextEnd: new Date("2026-11-30T19:00:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: 13, max: null },
        },
        {
          className: "For alle",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T17:30:00.000Z"),
          nextEnd: new Date("2026-12-02T19:00:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: 13, max: null },
        },
        {
          className: "Øvede",
          type: null,
          weekday: "SA",
          nextStart: new Date("2026-11-28T09:00:00.000Z"),
          nextEnd: new Date("2026-11-28T11:00:00.000Z"),
          rankRange: { min: -10, max: null },
          ageRange: { min: null, max: null },
        },
      ].sort((a, b) => a.nextStart.getTime() - b.nextStart.getTime()),
    );
  });
  it("should handle roskildekarateklub.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("roskildekarateklub.dk.html")),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual(
      [
        {
          className: "Kidzz, 3-5 år",
          type: null,
          weekday: "TH",
          nextStart: new Date("2026-12-03T15:30:00.000Z"),
          nextEnd: new Date("2026-12-03T16:30:00.000Z"),
          rankRange: { min: null, max: -21 },
          ageRange: { min: 3, max: 5 },
        },
        {
          className: "Kidzz, 5-7 år",
          type: null,
          weekday: "TH",
          nextStart: new Date("2026-12-03T16:30:00.000Z"),
          nextEnd: new Date("2026-12-03T17:30:00.000Z"),
          rankRange: { min: null, max: -21 },
          ageRange: { min: 5, max: 7 },
        },
        {
          className: "Børn, 8-14 år, Begyndere, 10.-9. mon",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T16:00:00.000Z"),
          nextEnd: new Date("2026-11-30T17:00:00.000Z"),
          rankRange: { min: -20.5, max: -19 },
          ageRange: { min: 8, max: 14 },
        },
        {
          className: "Børn, 8-14 år, Begyndere, 10.-9. mon",
          type: null,
          weekday: "TH",
          nextStart: new Date("2026-12-03T17:30:00.000Z"),
          nextEnd: new Date("2026-12-03T18:30:00.000Z"),
          rankRange: { min: -20.5, max: -19 },
          ageRange: { min: 8, max: 14 },
        },
        {
          className: "Børn, 8-14 år, Øvede, 8. mon +",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T17:00:00.000Z"),
          nextEnd: new Date("2026-11-30T18:15:00.000Z"),
          rankRange: { min: -18, max: -11 },
          ageRange: { min: 8, max: 14 },
        },
        {
          className: "Børn, 8-14 år, Øvede, 8. mon +",
          type: null,
          weekday: "TH",
          nextStart: new Date("2026-12-03T17:00:00.000Z"),
          nextEnd: new Date("2026-12-03T18:30:00.000Z"),
          rankRange: { min: -18, max: -11 },
          ageRange: { min: 8, max: 14 },
        },
        {
          className: "Voksne, +14 år, Begyndere, 10.-9. kyu",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T16:00:00.000Z"),
          nextEnd: new Date("2026-11-30T17:00:00.000Z"),
          rankRange: { min: -10.5, max: -9 },
          ageRange: { min: 14, max: null },
        },
        {
          className: "Voksne, +14 år, Begyndere, 10.-9. kyu",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T18:00:00.000Z"),
          nextEnd: new Date("2026-12-02T19:30:00.000Z"),
          rankRange: { min: -10.5, max: -9 },
          ageRange: { min: 14, max: null },
        },
        {
          className: "Voksne, +14 år, Let øvede, 8.-5. kyu",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T17:00:00.000Z"),
          nextEnd: new Date("2026-11-30T18:15:00.000Z"),
          rankRange: { min: -8, max: -5 },
          ageRange: { min: 14, max: null },
        },
        {
          className: "Voksne, +14 år, Let øvede, 8.-5. kyu",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T18:00:00.000Z"),
          nextEnd: new Date("2026-12-02T19:30:00.000Z"),
          rankRange: { min: -8, max: -5 },
          ageRange: { min: 14, max: null },
        },
        {
          className: "Voksne, +14 år, Øvede, 4. kyu +",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T18:15:00.000Z"),
          nextEnd: new Date("2026-11-30T19:30:00.000Z"),
          rankRange: { min: -4, max: null },
          ageRange: { min: 14, max: null },
        },
        {
          className: "Voksne, +14 år, Øvede, 4. kyu +",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T16:30:00.000Z"),
          nextEnd: new Date("2026-12-02T18:00:00.000Z"),
          rankRange: { min: -4, max: null },
          ageRange: { min: 14, max: null },
        },
        {
          className: "Kamphold, For Alle",
          type: "kamp",
          weekday: "TH",
          nextStart: new Date("2026-12-03T18:30:00.000Z"),
          nextEnd: new Date("2026-12-03T20:00:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
        },
        {
          className: "Katatræning, For øvede",
          type: "kata",
          weekday: "SU",
          nextStart: new Date("2026-11-29T08:30:00.000Z"),
          nextEnd: new Date("2026-11-29T10:30:00.000Z"),
          rankRange: { min: -10, max: null },
          ageRange: { min: null, max: null },
        },
        {
          className: "Kihontræning, For Alle",
          type: null,
          weekday: "SU",
          nextStart: new Date("2026-11-29T10:30:00.000Z"),
          nextEnd: new Date("2026-11-29T11:30:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
        },
      ].sort((a, b) => a.nextStart.getTime() - b.nextStart.getTime()),
    );
  });
  it("should handle nansensgadekarate.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("nansensgadekarate.dk.html")),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual(
      [
        {
          className: "Børn - Fra blåt bælte (8. mon) og op",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T15:45:00.000Z"),
          nextEnd: new Date("2026-11-30T16:45:00.000Z"),
          rankRange: { min: -18, max: -11 },
          ageRange: { min: null, max: null },
          instructors: ["Senpai Jens Madsen"],
        },
        {
          className: "Voksenhold 10.-5. kyu og begyndere",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T16:55:00.000Z"),
          nextEnd: new Date("2026-11-30T18:05:00.000Z"),
          rankRange: { min: -10, max: -5 },
          ageRange: { min: null, max: null },
          instructors: ["Sensei Rasmus Rasmussen", "Senpai Mikkel Døcker"],
        },
        {
          className: "Voksenhold fra 4. kyu",
          type: null,
          weekday: "MO",
          nextStart: new Date("2026-11-30T18:05:00.000Z"),
          nextEnd: new Date("2026-11-30T19:30:00.000Z"),
          rankRange: { min: -4, max: null },
          ageRange: { min: null, max: null },
          instructors: ["Shihan Allan Døcker", "senpai Per Ole Lind"],
        },
        {
          className: "Kamphold",
          type: "kamp",
          weekday: "TU",
          nextStart: new Date("2026-12-01T16:00:00.000Z"),
          nextEnd: new Date("2026-12-01T17:30:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
          instructors: ["Sensei Benno Rasmussen"],
        },
        {
          className: "Gradueringstræning 10.-5. kyu",
          type: null,
          weekday: "TU",
          nextStart: new Date("2026-12-01T17:30:00.000Z"),
          nextEnd: new Date("2026-12-01T19:00:00.000Z"),
          rankRange: { min: -10, max: -5 },
          ageRange: { min: null, max: null },
          instructors: ["Senpai Emil André", "senpai Omer Badreldin"],
        },
        {
          className: "Børn - Fra blåt bælte (8. mon) og op",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T15:00:00.000Z"),
          nextEnd: new Date("2026-12-02T15:55:00.000Z"),
          rankRange: { min: -18, max: -11 },
          ageRange: { min: null, max: null },
          instructors: [
            "Senpai Hanni Hanberg",
            "Senpai Martin Rejnholt Frederiksen",
          ],
        },
        {
          className: "Børn - Begynder til orange med streg (9. mon)",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T16:00:00.000Z"),
          nextEnd: new Date("2026-12-02T17:00:00.000Z"),
          rankRange: { min: null, max: -19 },
          ageRange: { min: null, max: null },
          instructors: ["Senpai Olivia Niebuhr", "senpai Anders Pedersen"],
        },
        {
          className: "Træning voksne - Begyndere + øvede",
          type: null,
          weekday: "WE",
          nextStart: new Date("2026-12-02T17:15:00.000Z"),
          nextEnd: new Date("2026-12-02T19:00:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
          instructors: ["Senpai Hanni Hanberg", "senpai Ida Nicole"],
        },
        {
          className: "Forældre/børn",
          type: null,
          weekday: "TH",
          nextStart: new Date("2026-12-03T15:00:00.000Z"),
          nextEnd: new Date("2026-12-03T15:45:00.000Z"),
          rankRange: { min: null, max: -21 },
          ageRange: { min: 5, max: 9 },
          instructors: ["Senpai Hanni Hanberg"],
        },
        {
          className: "Kamphold",
          type: "kamp",
          weekday: "TH",
          nextStart: new Date("2026-12-03T16:00:00.000Z"),
          nextEnd: new Date("2026-12-03T17:15:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
          instructors: ["Sensei Benno Rasmussen", "sensei Brian Jacobsen"],
        },
        {
          className: "Gradueringstræning 10.-5. kyu",
          type: null,
          weekday: "TH",
          nextStart: new Date("2026-12-03T17:30:00.000Z"),
          nextEnd: new Date("2026-12-03T19:00:00.000Z"),
          rankRange: { min: -10, max: -5 },
          ageRange: { min: null, max: null },
          instructors: [
            "Senpai Omer Badreldin",
            "Senpai Nicolaj Mugenast-Petersen",
            "Senpai Liv Steensen",
          ],
        },
        {
          className: "Åben dojo",
          type: null,
          weekday: "FR",
          nextStart: new Date("2026-12-04T07:00:00.000Z"),
          nextEnd: new Date("2026-12-04T08:00:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
          instructors: ["Senpei Tim Borelli Mikkelsen"],
        },
        {
          className: "Fællestræning",
          type: null,
          weekday: "SA",
          nextStart: new Date("2026-11-28T09:00:00.000Z"),
          nextEnd: new Date("2026-11-28T10:30:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
          instructors: ["Forskellige instruktører"],
        },
        {
          className: "Kata",
          type: "kata",
          weekday: "SU",
          nextStart: new Date("2026-11-29T09:00:00.000Z"),
          nextEnd: new Date("2026-11-29T10:30:00.000Z"),
          rankRange: { min: -10.5, max: null },
          ageRange: { min: null, max: null },
          instructors: [
            "Sensei Rasmus Rasmussen",
            "Senpai Hanni Hanberg",
            "Senpai Sunniva Sandbukt",
          ],
        },
      ].sort((a, b) => a.nextStart.getTime() - b.nextStart.getTime()),
    );
  });
  it("should handle risskovkarateskole.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("risskovkarateskole.dk.html")),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn og juniorer (til og med 16 år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        rankRange: { min: null, max: -11 },
        ageRange: { min: null, max: 16 },
      },
      {
        className: "Voksne (fra 17 år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: 17, max: null },
      },
      {
        className: "Børn og juniorer (til og med 16 år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        rankRange: { min: null, max: -11 },
        ageRange: { min: null, max: 16 },
      },
      {
        className: "Voksne (fra 17 år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        rankRange: { min: -10.5, max: null },
        ageRange: { min: 17, max: null },
      },
    ]);
  });
  it("should handle aarhus.ashihara.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("aarhus.ashihara.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Kamptræning",
        type: "kamp",
        weekday: "SA",
        nextStart: new Date("2026-11-28T09:00:00.000Z"),
        nextEnd: new Date("2026-11-28T10:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børnehold",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:15:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Viderekommende",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Begynderhold",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
      {
        className: "Juniorhold",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Onsdagstræning",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Begynderhold",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
      {
        className: "Viderekommende",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle svendborg-karateskole.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("svendborg-karateskole.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "VOKSNE - Begyndere til og med 7. kyu",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: -7 },
        instructors: ["Senpai Leif", "Ulrik"],
      },
      {
        className: "BØRN (inkl. begyndere)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:15:00.000Z"),
        nextEnd: new Date("2026-12-01T17:15:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -20.5, max: -11 },
        instructors: ["Senpai Bo", "Tariq"],
      },
      {
        className: "VOKSNE - Øvede 6. kyu etc",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:30:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -6, max: null },
        instructors: ["Sensei Kim", "Senpai Charlotte"],
      },
      {
        className: "KAMPTRÆNING",
        type: "kamp",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Sensei Kim"],
      },
      {
        className: "BØRN (inkl. begyndere)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:15:00.000Z"),
        nextEnd: new Date("2026-12-03T17:15:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -20.5, max: -11 },
        instructors: ["Senpai Bo", "Tariq"],
      },
      {
        className: "VOKSNE - Fælleshold (inkl. begyndere)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Nikolaj"],
      },
    ]);
  });
  it("should handle ensopeople.org HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ensopeople.org.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Sunday Fight",
        type: null,
        weekday: "SU",
        nextStart: new Date("2026-11-29T12:30:00.000Z"),
        nextEnd: new Date("2026-11-29T13:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Senpai Henrik"],
      },
      {
        className: "All round karate",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:30:00.000Z"),
        nextEnd: new Date("2026-12-01T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Senpai Tina", "Senpai Tobias"],
      },
      {
        className: "Fight class",
        type: "kamp",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:30:00.000Z"),
        nextEnd: new Date("2026-12-03T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Senpai Kristoffer"],
      },
      {
        className: "Friday Fight",
        type: null,
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:15:00.000Z"),
        nextEnd: new Date("2026-12-04T17:45:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Senpai Tobias"],
      },
    ]);
  });
  it("should handle middelfartkarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("middelfartkarate.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Kidzz",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 5, max: 9 },
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Nybegynder Kidzz 6-10 år",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 6, max: 10 },
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Juniormix",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Nybegynder børn og voksen",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede voksenhold",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:15:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
      {
        className: "Juniormix",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Nybegynder børn og voksen",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede voksenhold",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:15:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle aabenraakarateklub.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("aabenraakarateklub.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Diverse træning (annonceres på Facebook)",
        type: null,
        weekday: "SA",
        nextStart: new Date("2026-11-28T07:00:00.000Z"),
        nextEnd: new Date("2026-11-28T09:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Mon hold",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Kyu-grader",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
      {
        className: "Kids Hold 1",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Mon hold",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Kyu-grader",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
      {
        className: "Kids Hold 2",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Nybegynder hold",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Senpai hold",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle graastenkarateklub.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("graastenkarateklub.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Kidz 5-10 år",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 5, max: 10 },
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Børn (10-15 år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 10, max: 15 },
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksne (15 år og op efter)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 15, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn (10-15 år)",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: 10, max: 15 },
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksne (15 år og op efter)",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: 15, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn (10-15 år)",
        type: null,
        weekday: "FR",
        nextStart: new Date("2026-12-04T17:00:00.000Z"),
        nextEnd: new Date("2026-12-04T18:30:00.000Z"),
        ageRange: { min: 10, max: 15 },
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksne (15 år og op efter)",
        type: null,
        weekday: "FR",
        nextStart: new Date("2026-12-04T17:00:00.000Z"),
        nextEnd: new Date("2026-12-04T18:30:00.000Z"),
        ageRange: { min: 15, max: null },
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle ballerupkyokushin.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ballerupkyokushin.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Begyndere",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
      {
        className: "Begyndere",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle billund-if.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("billund-if.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Children (6-16 year old)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: 6, max: 16 },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Adults (16+ years old)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: 16, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Children (6-16 year old)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: 6, max: 16 },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Adults (16+ years old)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: 16, max: null },
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle aarhusshinkyokushinkarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("aarhusshinkyokushinkarate.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
      { className: "Træning" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Træning",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        type: null,
        className: "Træning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T19:00:00.000Z"),
        nextEnd: new Date("2026-12-01T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        type: null,
        className: "Træning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle karateklub.com-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("karateklub.com-teamoverviewplan.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Karate Kids I (6-7år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 6, max: 7 },
        rankRange: { min: null, max: -21 },
        instructors: ["Ea Eriksen", "Jacob Cheng Milsgaard"],
      },
      {
        className: "Karate Kids II (8-10år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 8, max: 10 },
        rankRange: { min: null, max: -21 },
        instructors: ["Ea Eriksen", "Jacob Cheng Milsgaard"],
      },
      {
        className: "Juniorer I (11-14år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 11, max: 14 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Juniorer II (15-17år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 15, max: 17 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Voksne begyndere (18+ år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Voksne øvede (18+ år)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        rankRange: { min: -10, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Kamphold",
        type: "kamp",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 11, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
          "Steffen Gebbel",
        ],
      },
      {
        className: "Juniorer I (11-14år)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 11, max: 14 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Juniorer II (15-17år)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 15, max: 17 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Voksne øvede (18+ år)",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        rankRange: { min: -10, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Karate Kids I (6-7år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: 6, max: 7 },
        rankRange: { min: null, max: -21 },
        instructors: ["Ea Eriksen", "Jacob Cheng Milsgaard"],
      },
      {
        className: "Karate Kids II (8-10år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: 8, max: 10 },
        rankRange: { min: null, max: -21 },
        instructors: ["Ea Eriksen", "Jacob Cheng Milsgaard"],
      },
      {
        className: "Juniorer I (11-14år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 11, max: 14 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Juniorer II (15-17år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 15, max: 17 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Voksne begyndere (18+ år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Voksne øvede (18+ år)",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        rankRange: { min: -10, max: null },
        instructors: [
          "Anjum Parwaiz",
          "Dirk Michel-Schertges",
          "Emil Herman Falk Jensen",
          "Erdinc Arslantas",
        ],
      },
      {
        className: "Kamphold",
        type: "kamp",
        weekday: "FR",
        nextStart: new Date("2026-12-04T17:00:00.000Z"),
        nextEnd: new Date("2026-12-04T18:30:00.000Z"),
        ageRange: { min: 11, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Erdinc Arslantas"],
      },
    ]);
  });
  it("should handle rkos2020.wixsite.com HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("rkos2020.wixsite.com.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "JUNIOR HOLD",
        type: null,
        instructors: ["Senpai Jesper"],
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 6, max: 15 },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "SENIOR HOLD",
        type: null,
        instructors: ["Senpai Per G.", "Senpai Per A."],
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 15, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "JUNIOR HOLD",
        type: null,
        instructors: ["Senpai Jesper"],
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: 6, max: 15 },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "SENIOR HOLD",
        type: null,
        instructors: ["Senpai Per G.", "Senpai Per A."],
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 15, max: null },
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Alle kan deltage",
        type: null,
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle saxkarate.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("saxkarate.dk-teamoverviewplan.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Boksefitness",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 12, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Brian Nyborg"],
      },
      {
        className: "Pandaerne",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: 6, max: 13 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Britta Olsen"],
      },
      {
        className: "Nye Voksne",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Ib Korczak"],
      },
      {
        className: "Øvede Voksne",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Ib Korczak"],
      },
      {
        className: "Boksefitness",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 12, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Brian Nyborg"],
      },
      {
        className: "Maribo Karateklub",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 6, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Ib Korczak"],
      },
      {
        className: "Karate Tigere",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: 12, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Peter Stahlschmidt", "Peter Stahlschmidt"],
      },
      {
        className: "Nye Voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Ib Korczak"],
      },
      {
        className: "Øvede Voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Ib Korczak"],
      },
    ]);
  });
  it("should handle jutsu.dk HTML structure", async () => {
    // The full schedule; the newcomers' summary above it repeats parts of it
    const $ = cheerio.load(fixture("jutsu.dk.html"));
    const schedule = $("p")
      .filter((_, el) => $(el).text().includes("ØVRIGE TRÆNINGSTIDER"))
      .nextAll();
    const parsedSchedules = renderClasses(
      schedule,
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Karate, Børn (5-7 år)- alle grader",
        weekday: "SU",
        nextStart: new Date("2026-11-29T09:00:00.000Z"),
        nextEnd: new Date("2026-11-29T10:00:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Karate, Ungdom (8-12 år) – alle grader",
        weekday: "SU",
        nextStart: new Date("2026-11-29T09:00:00.000Z"),
        nextEnd: new Date("2026-11-29T10:00:00.000Z"),
        ageRange: { min: 8, max: 12 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Karate, Ungdom (13-17 år) – alle grader",
        weekday: "SU",
        nextStart: new Date("2026-11-29T09:00:00.000Z"),
        nextEnd: new Date("2026-11-29T10:00:00.000Z"),
        ageRange: { min: 13, max: 17 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, Voksen (14-99 år) – alle grader",
        weekday: "SU",
        nextStart: new Date("2026-11-29T10:00:00.000Z"),
        nextEnd: new Date("2026-11-29T11:00:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Special træning, lukket hold",
        weekday: "SU",
        nextStart: new Date("2026-11-29T11:00:00.000Z"),
        nextEnd: new Date("2026-11-29T12:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kobudo, ungdom+voksen, begynder + øvet",
        weekday: "SU",
        nextStart: new Date("2026-11-29T11:00:00.000Z"),
        nextEnd: new Date("2026-11-29T13:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Special træning, lukket hold",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:00:00.000Z"),
        nextEnd: new Date("2026-11-30T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, katatræning",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, Voksen (14-99 år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className:
          "Familietræning, Børn, Unge, Voksen – der laves niveau og aldersopdeling",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, katatræning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Special træning, lukket hold",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Special træning, lukket hold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:00:00.000Z"),
        nextEnd: new Date("2026-12-02T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Unge 13-14 år",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 13, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, Voksne og Ungdom aspiranter samt sortbælter",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, Voksen (14-99 år) Nye og Kyu grader",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kobudo, Voksen",
        weekday: "WE",
        nextStart: new Date("2026-12-02T19:00:00.000Z"),
        nextEnd: new Date("2026-12-02T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate, fællestræning for alle",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Special træning, lukket hold",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle gladsaxekarateklub.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("gladsaxekarateklub.dk-teamoverviewplan.html"),
      new Date("2026-11-29T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Fitness",
        weekday: "SU",
        nextStart: new Date("2026-11-29T09:30:00.000Z"),
        nextEnd: new Date("2026-11-29T10:30:00.000Z"),
        ageRange: { min: 35, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Dorthe Majbritt Christoffersen"],
      },
      {
        className: "Kata Team GKK",
        weekday: "SU",
        nextStart: new Date("2026-11-29T11:00:00.000Z"),
        nextEnd: new Date("2026-11-29T12:30:00.000Z"),
        ageRange: { min: 7, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Alberte Skjoldager",
          "Kyoshi Jan Christoffersen",
          "Natascha Lychau Lauritsen",
        ],
      },
      {
        className: "Tiger",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:45:00.000Z"),
        nextEnd: new Date("2026-11-30T16:30:00.000Z"),
        ageRange: { min: 7, max: 9 },
        type: null,
        rankRange: { min: null, max: -16 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Cecilie Ping Bostrøm Christensen",
          "Henrik Rohde Søgaard",
          "Jenny Marie Krøyer",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Lykke Nørby Andersen",
          "Mette HØGEL",
        ],
      },
      {
        className: "Kumite",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 10, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Alberte Skjoldager",
          "Natascha Lychau Lauritsen",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "Drager",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:45:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 10, max: 13 },
        type: null,
        rankRange: { min: -20, max: -16 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Benjamin Qiuhua Brasholt",
          "Henrik Rohde Søgaard",
          "Jenny Marie Krøyer",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Lykke Nørby Andersen",
          "Mette HØGEL",
        ],
      },
      {
        className: "HATTATSU",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -5, max: -4 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Nicky Hendrich",
          "Sofia Ludore",
        ],
      },
      {
        className: "KIREI",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10, max: -6 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Lauritsen",
          "Henrik Rohde Søgaard",
          "Kristian Simonsen",
          "Nicky Hendrich",
          "Nina Skjoldager",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "RIKAI",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:45:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -3, max: -1 },
        instructors: [
          "Aksel Brinkløv Andersen",
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Nicky Hendrich",
          "Vlada Tarca",
        ],
      },
      {
        className: "Panter",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T16:45:00.000Z"),
        ageRange: { min: 4, max: 6 },
        type: null,
        rankRange: { min: null, max: null },
        instructors: [
          "Anika Tang Adsersen",
          "Miriam Andersen",
          "Nicoline Schandorph Kristensen",
          "Oscar Raft",
          "Peter Helmer",
          "Kyoshi Jan Christoffersen",
          "Simon Crnogorac Nielsen",
        ],
      },
      {
        className: "Cobra",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: 9, max: 13 },
        type: null,
        rankRange: { min: -6, max: -4 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Maria Tang Adsersen",
          "Marie Dinsen-Andersen",
          "Nicky Hendrich",
          "Stella Josefine Lilj Karakaxas",
        ],
      },
      {
        className: "Sihru",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: 40, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Henrik Rohde Søgaard", "Kyoshi Jan Christoffersen"],
      },
      {
        className: "NINTAI",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -1, max: null },
        instructors: [
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Nicky Hendrich",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "Drager",
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:45:00.000Z"),
        nextEnd: new Date("2026-12-02T16:30:00.000Z"),
        ageRange: { min: 10, max: 13 },
        type: null,
        rankRange: { min: -20, max: -16 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Benjamin Qiuhua Brasholt",
          "Henrik Rohde Søgaard",
          "Jenny Marie Krøyer",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Lykke Nørby Andersen",
          "Mette HØGEL",
        ],
      },
      {
        className: "Kumite",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 9, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Alberte Skjoldager",
          "Natascha Lychau Lauritsen",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "Tiger",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:45:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 7, max: 9 },
        type: null,
        rankRange: { min: null, max: -16 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Cecilie Ping Bostrøm Christensen",
          "Henrik Rohde Søgaard",
          "Jenny Marie Krøyer",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Lykke Nørby Andersen",
          "Mette HØGEL",
        ],
      },
      {
        className: "HATTATSU",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -5, max: -4 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Nicky Hendrich",
          "Sofia Ludore",
        ],
      },
      {
        className: "KIREI",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10, max: -6 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Lauritsen",
          "Henrik Rohde Søgaard",
          "Kristian Simonsen",
          "Nicky Hendrich",
          "Nina Skjoldager",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "RIKAI",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:30:00.000Z"),
        nextEnd: new Date("2026-12-02T19:45:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -3, max: -1 },
        instructors: [
          "Aksel Brinkløv Andersen",
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Nicky Hendrich",
          "Vlada Tarca",
        ],
      },
      {
        className: "Teknik",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:15:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -3, max: null },
        instructors: [
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "Cobra",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: 9, max: 13 },
        type: null,
        rankRange: { min: -6, max: -4 },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Kristian Simonsen",
          "Kyoshi Jan Christoffersen",
          "Maria Tang Adsersen",
          "Marie Dinsen-Andersen",
          "Nicky Hendrich",
          "Stella Josefine Lilj Karakaxas",
        ],
      },
      {
        className: "Fitness",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: 35, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Dorthe Majbritt Christoffersen"],
      },
      {
        className: "NINTAI",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -1, max: null },
        instructors: [
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Nicky Hendrich",
          "Kyoshi Jan Christoffersen",
        ],
      },
      {
        className: "Pensum",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:00:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -6, max: null },
        instructors: [
          "Anton Dinsen-Andersen",
          "Henrik Rohde Søgaard",
          "Jimmy Jørgensen",
          "Kristian Simonsen",
          "Mette HØGEL",
          "Kyoshi Jan Christoffersen",
          "Tanja Kagstrup",
        ],
      },
    ]);
  });
  it("should handle egedalkarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("egedalkarate.dk.html"),
      new Date("2026-11-29T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Kumite Fightday - Åben for alle",
        weekday: "SU",
        nextStart: new Date("2026-11-29T09:00:00.000Z"),
        nextEnd: new Date("2026-11-29T11:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn1",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:00:00.000Z"),
        nextEnd: new Date("2026-11-30T16:00:00.000Z"),
        ageRange: { min: 5, max: 6 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Børn 2",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 7, max: 8 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Team Egedal Kata",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn 5+6",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -4, max: null },
      },
      {
        className: "Team Egedal Kumite",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen/unge 2",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -4, max: -2 },
      },
      {
        className: "Voksen/unge 3",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -1, max: null },
      },
      {
        className: "Talent Kata (udtaget hold)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:00:00.000Z"),
        nextEnd: new Date("2026-12-01T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn 3",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: 9, max: 10 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Børn 4",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: 11, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kumite bobler og konkurrence (udtaget hold)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen/unge 1",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: -5 },
      },
      {
        className: "Team Egedal Kumite",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn 2",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 7, max: 8 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Team Egedal Kata",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn 6",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -1, max: null },
      },
      {
        className: "Børn 5",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -4, max: -2 },
      },
      {
        className: "Fri træning",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen/unge 2",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -4, max: -2 },
      },
      {
        className: "Team Egedal Kata (Elite)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:00:00.000Z"),
        nextEnd: new Date("2026-12-03T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn 3",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: 9, max: 10 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Børn 4",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: 11, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen/unge 1",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: -5 },
      },
      {
        className: "Egedal Karate Team Kumite",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen/unge 3",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -1, max: null },
      },
      {
        className: "Fri træning (alle er velkommen)",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle hillerodkarate.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("hillerodkarate.dk-teamoverviewplan.html"),
      new Date("2026-11-29T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Seniorer/gråbælter",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:30:00.000Z"),
        nextEnd: new Date("2026-11-30T16:30:00.000Z"),
        ageRange: { min: 60, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Frank Ulmer Jørgensen"],
      },
      {
        className: "Nye børn",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: null, max: -11 },
        instructors: ["Buster Secher-Majlund", "Randi Andersen"],
      },
      {
        className: "Øvede børn",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: -20, max: -11 },
        instructors: ["Buster Secher-Majlund", "Lars Bennetzen"],
      },
      {
        className: "Nye voksne",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Kim Fleron", "Søren Larsen"],
      },
      {
        className: "Nye voksne",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: -4 },
        instructors: ["Kim Fleron", "Søren Larsen"],
      },
      {
        className: "Brun/sortbælter",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -3, max: null },
        instructors: ["Lars Bennetzen", "Søren Larsen"],
      },
      {
        className: "Øvede voksne",
        weekday: "MO",
        nextStart: new Date("2026-11-30T19:00:00.000Z"),
        nextEnd: new Date("2026-11-30T20:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Dan (Dagistan) Tükenmez", "Jacob Grooss"],
      },
      {
        className: "Fritræning 1",
        weekday: "MO",
        nextStart: new Date("2026-11-30T20:00:00.000Z"),
        nextEnd: new Date("2026-11-30T21:00:00.000Z"),
        ageRange: { min: 8, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Søren Larsen"],
      },
      {
        className: "Kumite og stævnetræning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: 8, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
        instructors: ["Mohammad Ishaq", "Søren Larsen"],
      },
      {
        className: "Seniorer/gråbælter",
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:00:00.000Z"),
        nextEnd: new Date("2026-12-02T16:00:00.000Z"),
        ageRange: { min: 60, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Frank Ulmer Jørgensen"],
      },
      {
        className: "Mini karate",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Natalie Llantada Hansen"],
      },
      {
        className: "Nye børn",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: null, max: -11 },
        instructors: ["Buster Secher-Majlund", "Randi Andersen"],
      },
      {
        className: "Øvede børn",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: -20, max: -11 },
        instructors: ["Buster Secher-Majlund", "Lars Bennetzen"],
      },
      {
        className: "Nye voksne",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Kim Fleron", "Søren Larsen"],
      },
      {
        className: "Nye voksne",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: -4 },
        instructors: ["Kim Fleron", "Søren Larsen"],
      },
      {
        className: "Brun/sortbælter",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -3, max: null },
        instructors: ["Lars Bennetzen", "Søren Larsen"],
      },
      {
        className: "Øvede voksne",
        weekday: "WE",
        nextStart: new Date("2026-12-02T19:00:00.000Z"),
        nextEnd: new Date("2026-12-02T20:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Dan (Dagistan) Tükenmez", "Jacob Grooss"],
      },
      {
        className: "Fritræning 2",
        weekday: "WE",
        nextStart: new Date("2026-12-02T20:00:00.000Z"),
        nextEnd: new Date("2026-12-02T21:00:00.000Z"),
        ageRange: { min: 8, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Søren Larsen"],
      },
      {
        className: "Katahold",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:30:00.000Z"),
        nextEnd: new Date("2026-12-04T16:30:00.000Z"),
        ageRange: { min: 8, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
        instructors: ["Kim Fleron", "Søren Larsen"],
      },
      {
        className: "Seniorer/gråbælter",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:30:00.000Z"),
        nextEnd: new Date("2026-12-04T17:30:00.000Z"),
        ageRange: { min: 60, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Frank Ulmer Jørgensen"],
      },
      {
        className: "Instruktørtræning",
        weekday: "SA",
        nextStart: new Date("2026-12-05T07:00:00.000Z"),
        nextEnd: new Date("2026-12-05T08:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Lars Bennetzen", "Søren Larsen"],
      },
      {
        className: "Familiehold børn",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:00:00.000Z"),
        nextEnd: new Date("2026-12-05T09:00:00.000Z"),
        ageRange: { min: 6, max: 17 },
        type: null,
        rankRange: { min: null, max: -11 },
        instructors: ["Jacob Grooss"],
      },
      {
        className: "Familiehold voksne",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:00:00.000Z"),
        nextEnd: new Date("2026-12-05T09:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Jacob Grooss"],
      },
      {
        className: "Fællestræning",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:00:00.000Z"),
        nextEnd: new Date("2026-12-05T09:00:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Jacob Grooss"],
      },
      {
        className: "Stævnehold",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:00:00.000Z"),
        nextEnd: new Date("2026-12-05T10:00:00.000Z"),
        ageRange: { min: 8, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Mohammad Ishaq"],
      },
      {
        className: "Cardiohold",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T10:00:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Jacob Grooss"],
      },
    ]);
  });
  it("should handle odensesportscentrum.dk-karate HTML structure", async () => {
    const $ = cheerio.load(fixture("odensesportscentrum.dk-karate.html"));
    const parsedSchedules = renderClasses(
      $(".traeningstider-section").first(),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn (7-14 år) + Ungdom (15-17 år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:15:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 7, max: 17 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne begyndere (18+ år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:15:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne øvede (18+ år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:15:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Viderekomne brun/sortbælte (18+ år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -3, max: null },
      },
      {
        className: "Minikarate (5-7 år)",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:15:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Fritræning/konkurrencetræning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:15:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle kalundborgkarate.mento.club HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("kalundborgkarate.mento.club.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Karatekidz (7- ca. 10 år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T16:45:00.000Z"),
        ageRange: { min: 7, max: 10 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Minikarate 4-6 år",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T16:45:00.000Z"),
        ageRange: { min: 4, max: 6 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Voksne/Børn Alle grader (ca. 10-99 år)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:15:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne/Børn Alle grader (ca. 10-99 år)",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 10, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Brun/Sort-bælter Voksne/Børn",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -3, max: null },
      },
      {
        className: "Begynder/Let øvede: (+12år/Voksne, Hvid-grøn bælter)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: 12, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className:
          "Sportskarate (kamp uden hård kontakt, god motionstræning) for alle",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T09:30:00.000Z"),
        ageRange: { min: 6, max: 10 },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className:
          "Sportskarate (kamp uden hård kontakt, god motionstræning) for alle",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T10:30:00.000Z"),
        ageRange: { min: 11, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle odder-karate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("odder-karate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Fra 9. kyu (gul bælte og opefter)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -9, max: null },
      },
      {
        className: "Fra 9. kyu (gul bælte og opefter)",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -9, max: null },
      },
      {
        className: "Begynder, alle grader",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle ak-kbh.dk-holdplan HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ak-kbh.dk-holdplan.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Karate 6–9 år",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:30:00.000Z"),
        nextEnd: new Date("2026-11-30T16:30:00.000Z"),
        ageRange: { min: 6, max: 9 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Karate 10–14 år",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 10, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksentræning",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T18:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate 6–9 år",
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:30:00.000Z"),
        nextEnd: new Date("2026-12-02T16:30:00.000Z"),
        ageRange: { min: 6, max: 9 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Karate 10–14 år",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 10, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksentræning",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle faxekarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("faxekarate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Begynder",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:15:00.000Z"),
        nextEnd: new Date("2026-11-30T18:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Gul",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:15:00.000Z"),
        nextEnd: new Date("2026-11-30T18:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "GRØN- BLÅ – BRUN",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:15:00.000Z"),
        nextEnd: new Date("2026-11-30T19:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Gul",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "GRØN- BLÅ – BRUN",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "SORT",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle juelsmindekarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("juelsmindekarate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "10 – 7. kyu (hvid, gul, orange og grøn)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: -7 },
      },
      {
        className: "6. kyu – Dan (violet, brun og sort bælter)",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:45:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -6, max: null },
      },
      {
        className: "10 – 7. kyu (hvid, gul, orange og grøn)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: -7 },
      },
      {
        className: "6. kyu – Dan (violet, brun og sort bælter)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:45:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -6, max: null },
      },
    ]);
  });
  it("should handle skovbokarate.dk schedule cards", async () => {
    // As Skovbo's loadClasses reads them: the heading names the team, and the
    // label above it gives the age or level
    const $ = cheerio.load(fixture("skovbokarate.dk.html"));
    const now = new Date("2026-11-30T00:30:00.000Z");
    const parsedSchedules = $(".schedule-row")
      .toArray()
      .flatMap((row) => {
        const name = $(row).find("h3").text().trim();
        const label = $(row).find(".schedule-name > p").text().trim();
        const { ageRange, rankRange } = getAgeAndRankFromClassName(label);
        return renderClasses($(row).find(".schedule-times"), now, {
          className: name,
        }).map((c) => ({ ...c, ageRange, rankRange }));
      });
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Ung / voksen",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:45:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Ichiban",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:45:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Børnehold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: 8, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Ung / voksen",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Ichiban",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle gentoftekarate.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("gentoftekarate.dk-teamoverviewplan.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn & Ungdom",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 8, max: 24 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
      {
        className: "Voksne",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 25, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
      {
        className: "Børn & Ungdom",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 8, max: 24 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
      {
        className: "Voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 25, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
      {
        className: "Ninja-Kids",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T10:00:00.000Z"),
        ageRange: { min: 0, max: 10 },
        type: null,
        rankRange: { min: null, max: -21 },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
      {
        className: "Ninja-Kids (forældre)",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T10:00:00.000Z"),
        ageRange: { min: 6, max: null },
        type: null,
        rankRange: { min: null, max: -21 },
        instructors: ["John Hejndorf Kristiansen", "Lars Kaltoft"],
      },
      {
        className: "Børn & Ungdom",
        weekday: "SA",
        nextStart: new Date("2026-12-05T10:00:00.000Z"),
        nextEnd: new Date("2026-12-05T11:00:00.000Z"),
        ageRange: { min: 8, max: 24 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
      {
        className: "Voksne",
        weekday: "SA",
        nextStart: new Date("2026-12-05T10:00:00.000Z"),
        nextEnd: new Date("2026-12-05T11:00:00.000Z"),
        ageRange: { min: 25, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: [
          "John Hejndorf Kristiansen",
          "Lars Kaltoft",
          "Thomas Engelbrecht",
        ],
      },
    ]);
  });
  it("should handle itosukaidragoer.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("itosukaidragoer.dk-teamoverviewplan.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Mikro-karate",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T16:30:00.000Z"),
        ageRange: { min: 2, max: 6 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Frederik Fuhs", "Mia Carlsen", "Tejs Damkjær"],
      },
      {
        className: "Elite Hold",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 7, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Tejs Damkjær"],
      },
      {
        className: "Elite Hold",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:30:00.000Z"),
        nextEnd: new Date("2026-11-30T20:00:00.000Z"),
        ageRange: { min: 12, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Anne Sofie Gehl Winther", "Tejs Damkjær"],
      },
      {
        className: "Begynder Børn",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: 7, max: 15 },
        type: null,
        rankRange: { min: null, max: -11 },
        instructors: ["Tejs Damkjær"],
      },
      {
        className: "Øvet bør og ungdomshold",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:30:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 9, max: 16 },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Tejs Damkjær"],
      },
      {
        className: "Voksen Hold",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:30:00.000Z"),
        nextEnd: new Date("2026-12-01T20:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Mia Carlsen", "Peter Heneberg", "Tejs Damkjær"],
      },
      {
        className: "Elite Hold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: 12, max: 96 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Anne Sofie Gehl Winther", "Tejs Damkjær"],
      },
      {
        className: "Begynder Børn",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: 7, max: 15 },
        type: null,
        rankRange: { min: null, max: -11 },
        instructors: ["Tejs Damkjær"],
      },
      {
        className: "Øvet bør og ungdomshold",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 9, max: 16 },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Tejs Damkjær"],
      },
      {
        className: "Voksen Hold",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:30:00.000Z"),
        nextEnd: new Date("2026-12-03T20:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Mia Carlsen", "Peter Heneberg", "Tejs Damkjær"],
      },
    ]);
  });
  it("should handle amagerkarate.dk HTML structure", async () => {
    // A timetable grid: weekdays across the top, times down the side
    const parsedSchedules = renderClasses(
      fixture("amagerkarate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn, over 5 kyu",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -5, max: null },
      },
      {
        className: "Unge, +14år",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn, begynder",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:00:00.000Z"),
        nextEnd: new Date("2026-12-01T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn, over 5 kyu",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -5, max: null },
      },
      {
        className: "Unge, +14år",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn, begynder",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:00:00.000Z"),
        nextEnd: new Date("2026-12-03T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Stævnekata",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Stævnekata",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle hongkarate.dk HTML structure", async () => {
    // Weekdays across the top, each cell a class with its grades and time
    const parsedSchedules = renderClasses(
      fixture("hongkarate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn (fra ca. 5 år) og evt. forældre, åben for alle grader",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 5, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn (fra ca. 5 år) og evt. forældre, fra 8.kyu og opefter",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: 5, max: null },
        type: null,
        rankRange: { min: -8, max: null },
      },
      {
        className: "Unge/voksne, åben for alle grader",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:00:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn (fra ca. 5 år) og evt. forældre, åben for alle grader",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 5, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn (fra ca. 5 år) og evt. forældre, fra 8.kyu og opefter",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: 5, max: null },
        type: null,
        rankRange: { min: -8, max: null },
      },
      {
        className: "Unge/voksne, åben for alle grader",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle hokuto.dk HTML structure", async () => {
    // Teams down the side, weekdays across the top, a time and instructor in
    // each cell
    const parsedSchedules = renderClasses(
      fixture("hokuto.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Hold 10, Begyndere 6–7 år",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:30:00.000Z"),
        nextEnd: new Date("2026-11-30T16:30:00.000Z"),
        ageRange: { min: 6, max: 7 },
        type: null,
        rankRange: { min: null, max: null },
        instructors: ["Phu Senpai", "Flemming Senpai"],
      },
      {
        className: "Hold 1, Øvede 18+",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:45:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Henrik Sensei"],
      },
      {
        className: "Hold 9, Begyndere 8–17 år",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T16:30:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Michael Senpai"],
      },
      {
        className: "Hold 8, Øvede 8–17 år",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T16:30:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Josefine Senpai"],
      },
      {
        className: "Hold 2, Begyndere 18+",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T16:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Flemming Senpai"],
      },
      {
        className: "Hold 1, Øvede 18+",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Phu Senpai"],
      },
      {
        className: "Hold 9, Begyndere 8–17 år",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T16:30:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Michael Senpai"],
      },
      {
        className: "Hold 8, Øvede 8–17 år",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T16:30:00.000Z"),
        ageRange: { min: 8, max: 17 },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Josefine Senpai"],
      },
      {
        className: "Hold 2, Begyndere 18+",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T16:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
        instructors: ["Flemming Senpai"],
      },
      {
        className: "Hold 1, Øvede 18+",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T18:15:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10, max: null },
        instructors: ["Claus Senpai"],
      },
    ]);
  });
  it("should handle ringstedshotokan-jka.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ringstedshotokan-jka.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:15:00.000Z"),
        nextEnd: new Date("2026-11-30T17:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Farvede bælter unge og begynder voksne",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:15:00.000Z"),
        nextEnd: new Date("2026-11-30T18:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Sortbælte træning",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:15:00.000Z"),
        nextEnd: new Date("2026-11-30T19:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:15:00.000Z"),
        nextEnd: new Date("2026-12-03T17:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Farvede bælter unge og begynder voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:15:00.000Z"),
        nextEnd: new Date("2026-12-03T18:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Sortbælte træning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:15:00.000Z"),
        nextEnd: new Date("2026-12-03T19:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle helsingorkarate.dk HTML structure", async () => {
    // Hold 1 is "midlertidigt lukket", so it's left out
    const parsedSchedules = renderClasses(
      fixture("helsingorkarate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Hold 3. Voksne, alle niveauer",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Hold 2. Børn/unge 9 år og op, alle niveauer",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 9, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Hold 3. Voksne, alle niveauer",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Hold 2. Børn/unge 9 år og op, alle niveauer",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:00:00.000Z"),
        ageRange: { min: 9, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Hold 3. Voksne, alle niveauer",
        weekday: "FR",
        nextStart: new Date("2026-12-04T17:00:00.000Z"),
        nextEnd: new Date("2026-12-04T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle undloesekickboxing.klub-modul.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("undloesekickboxing.klub-modul.dk-teamoverviewplan.html"),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Karate (børn & unge)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: 4, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Karate (voksne)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: 16, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle skanderborgkarateakademi.dk Holdsport activities", async () => {
    // Six weeks of training sessions, recurring weekly per team
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("skanderborgkarateakademi.dk-activities.json")),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Begynder",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:15:00.000Z"),
        nextEnd: new Date("2026-11-30T17:10:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvet",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:15:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "NinjaKidz",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T16:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Begynder",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:15:00.000Z"),
        nextEnd: new Date("2026-12-02T17:10:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvet",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:15:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Brun/Sortbælte",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -3, max: null },
      },
    ]);
  });
  it("should handle gilleleje-karate.dk Holdsport activities", async () => {
    // The club's own training type, and sessions shared by two teams
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("gilleleje-karate.dk-activities.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { trainingTypes: [2, 148927], monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Alle",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 9, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Tiger holdet",
        weekday: "MO",
        nextStart: new Date("2026-12-07T15:45:00.000Z"),
        nextEnd: new Date("2026-12-07T16:30:00.000Z"),
        ageRange: { min: 6, max: 8 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Alle",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T17:30:00.000Z"),
        ageRange: { min: 9, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:30:00.000Z"),
        nextEnd: new Date("2026-12-07T19:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle keikokan.dk Holdsport activities", async () => {
    // Sessions for several teams, whose grades come from the team names:
    // "Nye - øvede 9-25år (ingen grad - 6kyu)"
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("keikokan.dk-activities.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Begynder, øvede",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:45:00.000Z"),
        ageRange: { min: 9, max: null },
        type: null,
        rankRange: { min: -10.5, max: -6 },
      },
      {
        className: "Kobudo - Selvforsvar - kamptræning",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:45:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Tumlekids",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T16:45:00.000Z"),
        ageRange: { min: 5, max: 8 },
        type: null,
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Begynder, øvede",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:45:00.000Z"),
        nextEnd: new Date("2026-12-07T17:30:00.000Z"),
        ageRange: { min: 9, max: null },
        type: null,
        rankRange: { min: -10.5, max: -6 },
      },
      {
        className: "Kobudo ALLE",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:30:00.000Z"),
        nextEnd: new Date("2026-12-07T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        weekday: "MO",
        nextStart: new Date("2026-12-07T18:00:00.000Z"),
        nextEnd: new Date("2026-12-07T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle taifu.dk Holdsport activities", async () => {
    // One-off seminars and the New Year's training don't recur, so they're
    // left out
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("taifu.dk-activities.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Motorikholdet",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Fritræning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Basis børn",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Øvet hold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Basis voksne",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Avanceret hold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Fællesholdet",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:15:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Katatræning",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:00:00.000Z"),
        nextEnd: new Date("2026-12-05T09:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Minikarate",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:45:00.000Z"),
        nextEnd: new Date("2026-12-05T10:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Basis børn",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Øvet hold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:00:00.000Z"),
        nextEnd: new Date("2026-12-07T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Avanceret hold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T18:00:00.000Z"),
        nextEnd: new Date("2026-12-07T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle tstkarateskole.dk Holdsport activities", async () => {
    // Reminders after a session's name are dropped: "Fri træning -
    // tilmelding pårkævet!"
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("tstkarateskole.dk-activities.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Junior/Senior",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børnehold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Fri træning",
        weekday: "SU",
        nextStart: new Date("2026-12-06T09:00:00.000Z"),
        nextEnd: new Date("2026-12-06T10:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Junior/Senior",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børnehold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Stævnetræning KUN fra gult bælte og opefter",
        weekday: "FR",
        nextStart: new Date("2026-12-11T16:00:00.000Z"),
        nextEnd: new Date("2026-12-11T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle roedovrekarateskole.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("roedovrekarateskole.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn og juniorer (8 - 13 år)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:15:00.000Z"),
        ageRange: { min: 8, max: 13 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne (14-)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:30:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn og juniorer (8 - 13 år)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:45:00.000Z"),
        nextEnd: new Date("2026-12-03T17:15:00.000Z"),
        ageRange: { min: 8, max: 13 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne (14-)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: 14, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle aarhus-karate-skole.dk HTML structure", async () => {
    // "Lørdag: 10:00 - 11:00 (kamptræning)" names its own class
    const parsedSchedules = renderClasses(
      fixture("aarhus-karate-skole.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Voksne",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:00:00.000Z"),
        nextEnd: new Date("2026-12-01T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne, Kamptræning",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T10:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle silkeborgkarateklub.dk HTML structure", async () => {
    // "Mandag kl. 17.30 til kl. 18.30: nye og let øvede – 8-7 kyu": the
    // name comes after the schedule
    const parsedSchedules = renderClasses(
      fixture("silkeborgkarateklub.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Nye og let øvede – 8-7 kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: -7 },
      },
      {
        className: "Øvede – 6. kyu og op",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -6, max: null },
      },
      {
        className: "Senior træning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T19:00:00.000Z"),
        nextEnd: new Date("2026-12-03T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Nye og let øvede – 8-7 kyu",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: -7 },
      },
      {
        className: "Øvede – 6. kyu og op",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:30:00.000Z"),
        nextEnd: new Date("2026-12-07T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -6, max: null },
      },
      {
        className: "Senior træning",
        weekday: "MO",
        nextStart: new Date("2026-12-07T19:00:00.000Z"),
        nextEnd: new Date("2026-12-07T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle karate-akademi.dk HTML structure", async () => {
    // A team, then its times with the level after a full stop: "Mini karate
    // 5 – 7 år" > "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
    const parsedSchedules = renderClasses(
      fixture("karate-akademi.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) =>
          a.nextStart.getTime() - b.nextStart.getTime() ||
          a.className.localeCompare(b.className),
      ),
    ).toEqual([
      {
        className: "Mini karate 5 – 7 år, Begynder",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:00:00.000Z"),
        nextEnd: new Date("2026-12-01T15:45:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Mini karate 5 – 7 år, Let øvede",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:00:00.000Z"),
        nextEnd: new Date("2026-12-01T15:45:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Børn/unge 8 – 11 år, Begynder 10-8 kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:45:00.000Z"),
        nextEnd: new Date("2026-12-01T16:45:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: -8 },
      },
      {
        className: "Børn/unge 8 – 11 år, Let øvede 7-4 kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:45:00.000Z"),
        nextEnd: new Date("2026-12-01T16:45:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: -4 },
      },
      {
        className: "Børn/unge 8 – 11 år, Øvede 3-1 kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:45:00.000Z"),
        nextEnd: new Date("2026-12-01T16:45:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: -1 },
      },
      {
        className: "Børn/unge 12 – 14 år, Begynder 10 – 8.kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -10, max: -8 },
      },
      {
        className: "Børn/unge 12 – 14 år, Let øvede 7 – 4.kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -7, max: -4 },
      },
      {
        className: "Børn/unge 12 – 14 år, Øvede 3 – 1 kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -3, max: -1 },
      },
      {
        className: "Ungdomsholdet 15 – 24 år, Begynder 10 – 8 kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:45:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -10, max: -8 },
      },
      {
        className: "Ungdomsholdet 15 – 24 år, Let øvede 7 – 4.kyu",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:45:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -7, max: -4 },
      },
      {
        className: "Ungdomsholdet 15 – 24 år, Øvede 3.kyu – Dan",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:45:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -3, max: null },
      },
      {
        className: "Mini karate 5 – 7 år, Begynder",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:00:00.000Z"),
        nextEnd: new Date("2026-12-03T15:45:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Mini karate 5 – 7 år, Let øvede",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:00:00.000Z"),
        nextEnd: new Date("2026-12-03T15:45:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Børn/unge 8 – 11 år, Begynder 10-8 kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:45:00.000Z"),
        nextEnd: new Date("2026-12-03T16:45:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: -8 },
      },
      {
        className: "Børn/unge 8 – 11 år, Let øvede 7-4 kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:45:00.000Z"),
        nextEnd: new Date("2026-12-03T16:45:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: -4 },
      },
      {
        className: "Børn/unge 8 – 11 år, Øvede 3-1 kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:45:00.000Z"),
        nextEnd: new Date("2026-12-03T16:45:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: -1 },
      },
      {
        className: "Børn/unge 12 – 14 år, Begynder 10 – 8.kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T17:45:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -10, max: -8 },
      },
      {
        className: "Børn/unge 12 – 14 år, Let øvede 7 – 4.kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T17:45:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -7, max: -4 },
      },
      {
        className: "Børn/unge 12 – 14 år, Øvede 3 – 1 kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T17:45:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -3, max: -1 },
      },
      {
        className: "Ungdomsholdet 15 – 24 år, Begynder 10 – 8 kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:45:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -10, max: -8 },
      },
      {
        className: "Ungdomsholdet 15 – 24 år, Let øvede 7 – 4.kyu",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:45:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -7, max: -4 },
      },
      {
        className: "Ungdomsholdet 15 – 24 år, Øvede 3.kyu – Dan",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:45:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -3, max: null },
      },
      {
        className: "Børn/unge 8 – 11 år",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:30:00.000Z"),
        nextEnd: new Date("2026-12-05T09:30:00.000Z"),
        ageRange: { min: 8, max: 11 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Mini karate 5-7 år",
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:30:00.000Z"),
        nextEnd: new Date("2026-12-05T09:30:00.000Z"),
        ageRange: { min: 5, max: 7 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Børn/unge 12 – 14 år",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:30:00.000Z"),
        nextEnd: new Date("2026-12-05T10:30:00.000Z"),
        ageRange: { min: 12, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Ungdomsholdet 15 – 24 år",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:30:00.000Z"),
        nextEnd: new Date("2026-12-05T10:30:00.000Z"),
        ageRange: { min: 15, max: 24 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle mujin-kai.dk HTML structure", async () => {
    // A team introducing its times: "Børnehold (lille sal i stueetagen):" >
    // "Mandag: 17:30 – 19:00 Fællestræning begge hold", "Onsdag: 17:30 – 18:30"
    const parsedSchedules = renderClasses(
      fixture("mujin-kai.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) =>
          a.nextStart.getTime() - b.nextStart.getTime() ||
          a.className.localeCompare(b.className),
      ),
    ).toEqual([
      {
        className: "Børnehold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksenhold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børnehold, Fællestræning begge hold",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:30:00.000Z"),
        nextEnd: new Date("2026-12-04T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksenhold, Fællestræning begge hold",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:30:00.000Z"),
        nextEnd: new Date("2026-12-04T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksenhold, Mulighed for selvtræning",
        weekday: "FR",
        nextStart: new Date("2026-12-04T18:00:00.000Z"),
        nextEnd: new Date("2026-12-04T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børnehold, Fællestræning begge hold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksenhold, Fællestræning begge hold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle shinken.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("shinken.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børn begynder/øvet",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksen begynder/øvet",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn begynder/forældre-børn træning",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Voksen begynder",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:00:00.000Z"),
        nextEnd: new Date("2026-12-07T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle hgfhammel.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("hgfhammel.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Nybegyndere",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Letøvede",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Øvede",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:00:00.000Z"),
        nextEnd: new Date("2026-12-07T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle nbudo.klub-modul.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("nbudo.klub-modul.dk-teamoverviewplan.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "3XF",
        type: null,
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 15, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Martin Stolpe-Thomsen",
          "Rasmus Stolpe-Thomsen",
          "Trine Kirkeby",
        ],
      },
      {
        className: "Kyokushin Karate Børn (Humlebæk)",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 8, max: null },
        rankRange: { min: null, max: -11 },
        instructors: ["Mathias Kleemann", "Michael Ellesøe", "Mie Ellesøe"],
      },
      {
        className: "Kyokushin Karate Junior / Voksen (Humlebæk)",
        type: null,
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: 8, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Alex Watz", "Michael Ellesøe", "Mie Ellesøe"],
      },
      {
        className: "Ju-Jitsu Konkurrence",
        type: null,
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:30:00.000Z"),
        ageRange: { min: 8, max: 50 },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Carsten Panduro",
          "Christoffer Von Sehested",
          "Martin Stolpe-Thomsen",
          "Thomas Juul",
        ],
      },
      {
        className: "Jiu-Jitsu Begynder / Familiehold",
        type: null,
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:00:00.000Z"),
        nextEnd: new Date("2026-12-05T09:00:00.000Z"),
        ageRange: { min: 7, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Klaus Mühlbach",
          "Michael David Cole",
          "Nick Folkmann",
          "Rasmus Stolpe-Thomsen",
          "Signe Stolpe-Thomsen",
          "Thomas Juul",
        ],
      },
      {
        className: "Kyokushin Karate Junior / Voksen (Humlebæk)",
        type: null,
        weekday: "SA",
        nextStart: new Date("2026-12-05T08:30:00.000Z"),
        nextEnd: new Date("2026-12-05T10:00:00.000Z"),
        ageRange: { min: 8, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Alex Watz", "Michael Ellesøe", "Mie Ellesøe"],
      },
      {
        className: "Jiu-Jitsu Tumlehold",
        type: null,
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:15:00.000Z"),
        nextEnd: new Date("2026-12-05T09:45:00.000Z"),
        ageRange: { min: 3, max: 6 },
        rankRange: { min: -10.5, max: null },
        instructors: ["Klaus Mühlbach"],
      },
      {
        className: "Kyokushin Karate Børn (Humlebæk)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:00:00.000Z"),
        ageRange: { min: 8, max: null },
        rankRange: { min: null, max: -11 },
        instructors: ["Mathias Kleemann", "Michael Ellesøe", "Mie Ellesøe"],
      },
      {
        className: "Jiu-Jitsu Begynder / Familiehold",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T17:45:00.000Z"),
        ageRange: { min: 7, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Klaus Mühlbach",
          "Michael David Cole",
          "Nick Folkmann",
          "Rasmus Stolpe-Thomsen",
          "Signe Stolpe-Thomsen",
          "Thomas Juul",
        ],
      },
      {
        className: "Kyokushin Karate Junior / Voksen (Humlebæk)",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:00:00.000Z"),
        nextEnd: new Date("2026-12-07T18:30:00.000Z"),
        ageRange: { min: 8, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: ["Alex Watz", "Michael Ellesøe", "Mie Ellesøe"],
      },
      {
        className: "Jiu-Jitsu Voksen / Fortsætter - Fra 13 år og op",
        type: null,
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:45:00.000Z"),
        nextEnd: new Date("2026-12-07T19:15:00.000Z"),
        ageRange: { min: 13, max: null },
        rankRange: { min: -10.5, max: null },
        instructors: [
          "Christoffer Von Sehested",
          "Martin Stolpe-Thomsen",
          "Rasmus Stolpe-Thomsen",
          "Thomas Juul",
        ],
      },
    ]);
  });
  it("should handle hkk.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("hkk.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { monGrades: false },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Basis – Ugehold (Hvid-rødt bælte – børn og voksne)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede – Ugehold (grønt-brunt bælte – børn og voksne)",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Basis – Ugehold (Hvid-rødt bælte – børn og voksne)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede – Ugehold (grønt-brunt bælte – børn og voksne)",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className:
          "ShoNi – Holdet for dem der træner mod sort bælte eller Dan-grader",
        weekday: "MO",
        nextStart: new Date("2026-12-07T15:00:00.000Z"),
        nextEnd: new Date("2026-12-07T16:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: 0, max: null },
      },
    ]);
  });
  it("should handle karatekbh.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("karatekbh.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Mini-karate (4-6 år), forældre velkomne",
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:15:00.000Z"),
        nextEnd: new Date("2026-12-02T15:45:00.000Z"),
        ageRange: { min: 4, max: 6 },
        type: null,
        rankRange: { min: null, max: -21 },
      },
      {
        className: "Ungdomshold (fra 11 år)",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 11, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børnehold (fra 7 år)",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 7, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksenhold/ungdomshold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Ungdomshold/voksenhold",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Fællestræning",
        weekday: "SU",
        nextStart: new Date("2026-12-06T09:00:00.000Z"),
        nextEnd: new Date("2026-12-06T11:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børne/ungdomshold (begyndere/øvede)",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:30:00.000Z"),
        nextEnd: new Date("2026-12-07T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -20.5, max: -11 },
      },
    ]);
  });
  it("should handle praestoekarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("praestoekarate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Træning" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Alle grader",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:00:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Sort bælter og selvtræning for voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Træning",
        weekday: "SU",
        nextStart: new Date("2026-12-06T11:30:00.000Z"),
        nextEnd: new Date("2026-12-06T13:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle ashiharahadsund.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ashiharahadsund.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "BØRN",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "VOKSNE",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:30:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "BØRN",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T16:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "VOKSNE",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "FÆLLES",
        weekday: "SA",
        nextStart: new Date("2026-12-05T09:00:00.000Z"),
        nextEnd: new Date("2026-12-05T11:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle ashihara-sonderborg.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ashihara-sonderborg.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Børneholdet",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksenholdet",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Cardio/styrke og kamp",
        weekday: "TU",
        nextStart: new Date("2026-12-01T19:30:00.000Z"),
        nextEnd: new Date("2026-12-01T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børneholdet",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksenholdet",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Cardio/styrke og kamp",
        weekday: "TH",
        nextStart: new Date("2026-12-03T19:30:00.000Z"),
        nextEnd: new Date("2026-12-03T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Sparring/kamp/pudetræning fælles med voksenholdet",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T15:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Sparring/kamp/pudetræning fælles med børneholdet",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T15:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kata træning fælles med voksenholdet",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kata træning fælles med børneholdet",
        weekday: "FR",
        nextStart: new Date("2026-12-04T16:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kata",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Våbentræning",
        weekday: "FR",
        nextStart: new Date("2026-12-04T17:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle viborgkampsport.dk-boern HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("viborgkampsport.dk-boern.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Børnehold" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Begyndere",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 7, max: 10 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede / udvalgte",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 7, max: 10 },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "Begyndere",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:00:00.000Z"),
        ageRange: { min: 7, max: 10 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Øvede / udvalgte",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:30:00.000Z"),
        ageRange: { min: 7, max: 10 },
        type: null,
        rankRange: { min: -10, max: null },
      },
    ]);
  });
  it("should handle viborgkampsport.dk-juniorer HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("viborgkampsport.dk-juniorer.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Juniorhold" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Juniorhold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 11, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Juniorhold",
        weekday: "SU",
        nextStart: new Date("2026-12-06T09:00:00.000Z"),
        nextEnd: new Date("2026-12-06T10:30:00.000Z"),
        ageRange: { min: 11, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Juniorhold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T16:00:00.000Z"),
        nextEnd: new Date("2026-12-07T17:30:00.000Z"),
        ageRange: { min: 11, max: 14 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle viborgkampsport.dk-voksne HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("viborgkampsport.dk-voksne.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Voksenhold" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Voksenhold",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:45:00.000Z"),
        nextEnd: new Date("2026-12-02T19:15:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksenhold",
        weekday: "SU",
        nextStart: new Date("2026-12-06T09:00:00.000Z"),
        nextEnd: new Date("2026-12-06T10:30:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksenhold",
        weekday: "MO",
        nextStart: new Date("2026-12-07T17:45:00.000Z"),
        nextEnd: new Date("2026-12-07T19:15:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle sportskarate.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("sportskarate.dk-teamoverviewplan.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Future Team",
        weekday: "MO",
        nextStart: new Date("2026-11-30T15:00:00.000Z"),
        nextEnd: new Date("2026-11-30T16:00:00.000Z"),
        ageRange: { min: 7, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Elite",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 5, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 5, max: 10 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 8, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:30:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: 11, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Olympic",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Elite",
        weekday: "TU",
        nextStart: new Date("2026-12-01T07:00:00.000Z"),
        nextEnd: new Date("2026-12-01T08:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T16:15:00.000Z"),
        ageRange: { min: 3, max: 6 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 5, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Mini-karate 4-5 år",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T16:15:00.000Z"),
        ageRange: { min: 4, max: 5 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "TU",
        nextStart: new Date("2026-12-01T15:30:00.000Z"),
        nextEnd: new Date("2026-12-01T16:30:00.000Z"),
        ageRange: { min: 5, max: 10 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 8, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:45:00.000Z"),
        nextEnd: new Date("2026-12-01T17:45:00.000Z"),
        ageRange: { min: 11, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Future Team",
        weekday: "WE",
        nextStart: new Date("2026-12-02T15:00:00.000Z"),
        nextEnd: new Date("2026-12-02T16:00:00.000Z"),
        ageRange: { min: 7, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Elite",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 5, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 5, max: 10 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 8, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:30:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: 11, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Olympic",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Elite",
        weekday: "TH",
        nextStart: new Date("2026-12-03T07:00:00.000Z"),
        nextEnd: new Date("2026-12-03T08:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T16:15:00.000Z"),
        ageRange: { min: 3, max: 6 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T17:30:00.000Z"),
        ageRange: { min: 5, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Mini-karate 4-5 år",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T16:15:00.000Z"),
        ageRange: { min: 4, max: 5 },
        type: null,
        rankRange: { min: null, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "TH",
        nextStart: new Date("2026-12-03T15:30:00.000Z"),
        nextEnd: new Date("2026-12-03T16:30:00.000Z"),
        ageRange: { min: 5, max: 10 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T17:45:00.000Z"),
        ageRange: { min: 8, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn & unge",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:45:00.000Z"),
        nextEnd: new Date("2026-12-03T17:45:00.000Z"),
        ageRange: { min: 11, max: 16 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Prøvetræning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksne",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: 15, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Elite",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:30:00.000Z"),
        ageRange: { min: 13, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Olympic",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:30:00.000Z"),
        ageRange: { min: 18, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Future Team",
        weekday: "FR",
        nextStart: new Date("2026-12-04T15:00:00.000Z"),
        nextEnd: new Date("2026-12-04T17:30:00.000Z"),
        ageRange: { min: 7, max: 15 },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle odensekarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("odensekarate.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Kamptræning",
        weekday: "SU",
        nextStart: new Date("2026-11-29T11:00:00.000Z"),
        nextEnd: new Date("2026-11-29T12:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Alm. træning",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Alm. træning",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle randerskarateskole.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("randerskarateskole.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "Tumlingehold",
        weekday: "SA",
        nextStart: new Date("2026-11-28T08:00:00.000Z"),
        nextEnd: new Date("2026-11-28T08:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Motionskarate",
        weekday: "SA",
        nextStart: new Date("2026-11-28T08:00:00.000Z"),
        nextEnd: new Date("2026-11-28T08:45:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kamptræning",
        weekday: "SA",
        nextStart: new Date("2026-11-28T09:00:00.000Z"),
        nextEnd: new Date("2026-11-28T10:30:00.000Z"),
        ageRange: { min: 15, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn/junior let øvet",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -20, max: -11 },
      },
      {
        className: "Børn/junior mellem",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Børn/junior avanceret",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksen mellem",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen avanceret",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:30:00.000Z"),
        nextEnd: new Date("2026-11-30T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn/junior begynder",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksen begynder",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:30:00.000Z"),
        nextEnd: new Date("2026-12-01T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kamphold",
        weekday: "TU",
        nextStart: new Date("2026-12-01T18:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn/junior let øvet",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -20, max: -11 },
      },
      {
        className: "Børn/junior mellem",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Børn/junior avanceret",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksen avanceret",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:00:00.000Z"),
        nextEnd: new Date("2026-12-02T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Voksen mellem",
        weekday: "WE",
        nextStart: new Date("2026-12-02T18:30:00.000Z"),
        nextEnd: new Date("2026-12-02T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Børn/junior begynder",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "Voksen begynder",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:30:00.000Z"),
        nextEnd: new Date("2026-12-03T18:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "Kamphold",
        weekday: "TH",
        nextStart: new Date("2026-12-03T18:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: 15, max: null },
        type: "kamp",
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
  it("should handle ashihara-frederiksberg.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ashihara-frederiksberg.dk.html"),
      new Date("2026-11-28T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toEqual([
      {
        className: "BØRN - TUMLINGER (3-5 ÅR)",
        weekday: "SA",
        nextStart: new Date("2026-11-28T08:00:00.000Z"),
        nextEnd: new Date("2026-11-28T09:00:00.000Z"),
        ageRange: { min: 3, max: 5 },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "VOKSNE SABAKI -ØVEDE",
        weekday: "SA",
        nextStart: new Date("2026-11-28T10:30:00.000Z"),
        nextEnd: new Date("2026-11-28T12:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "BØRN - BEGYNDER",
        weekday: "MO",
        nextStart: new Date("2026-11-30T16:00:00.000Z"),
        nextEnd: new Date("2026-11-30T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: null, max: -11 },
      },
      {
        className: "VOKSNE - ALLE",
        weekday: "MO",
        nextStart: new Date("2026-11-30T17:00:00.000Z"),
        nextEnd: new Date("2026-11-30T18:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "VOKSNE SABAKI/KONDITION - ALLE",
        weekday: "MO",
        nextStart: new Date("2026-11-30T18:30:00.000Z"),
        nextEnd: new Date("2026-11-30T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "BØRN - ØVEDE",
        weekday: "TU",
        nextStart: new Date("2026-12-01T16:00:00.000Z"),
        nextEnd: new Date("2026-12-01T17:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -20, max: -11 },
      },
      {
        className: "VOKSNE -ØVEDE",
        weekday: "TU",
        nextStart: new Date("2026-12-01T17:30:00.000Z"),
        nextEnd: new Date("2026-12-01T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "COOL-DOWN OG GRADUERINGSTRÆNING",
        weekday: "TU",
        nextStart: new Date("2026-12-01T19:00:00.000Z"),
        nextEnd: new Date("2026-12-01T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "JUNIOR - ØVEDE",
        weekday: "WE",
        nextStart: new Date("2026-12-02T16:00:00.000Z"),
        nextEnd: new Date("2026-12-02T17:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "VOKSNE - ALLE",
        weekday: "WE",
        nextStart: new Date("2026-12-02T17:30:00.000Z"),
        nextEnd: new Date("2026-12-02T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "VOKSNE SABAKI/KONDITION- ALLE",
        weekday: "WE",
        nextStart: new Date("2026-12-02T19:00:00.000Z"),
        nextEnd: new Date("2026-12-02T20:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "JUNIOR - BEGYNDER",
        weekday: "TH",
        nextStart: new Date("2026-12-03T16:00:00.000Z"),
        nextEnd: new Date("2026-12-03T17:20:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
      {
        className: "VOKSNE - ØVEDE",
        weekday: "TH",
        nextStart: new Date("2026-12-03T17:30:00.000Z"),
        nextEnd: new Date("2026-12-03T19:00:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10, max: null },
      },
      {
        className: "COOL-DOWN OG GRADUERINGSTRÆNING",
        weekday: "TH",
        nextStart: new Date("2026-12-03T19:00:00.000Z"),
        nextEnd: new Date("2026-12-03T19:30:00.000Z"),
        ageRange: { min: null, max: null },
        type: null,
        rankRange: { min: -10.5, max: null },
      },
    ]);
  });
});

describe("getRRuleWeekdaysByFullDanishName", () => {
  it("should return correct weekdays for single Danish full names", () => {
    expect(getRRuleWeekdaysByFullDanishName("Mandag")).toEqual([RRule.MO]);
    expect(getRRuleWeekdaysByFullDanishName("Tirsdag")).toEqual([RRule.TU]);
    expect(getRRuleWeekdaysByFullDanishName("Onsdag")).toEqual([RRule.WE]);
    expect(getRRuleWeekdaysByFullDanishName("Torsdag")).toEqual([RRule.TH]);
    expect(getRRuleWeekdaysByFullDanishName("Fredag")).toEqual([RRule.FR]);
    expect(getRRuleWeekdaysByFullDanishName("Lørdag")).toEqual([RRule.SA]);
    expect(getRRuleWeekdaysByFullDanishName("Søndag")).toEqual([RRule.SU]);
  });

  it("should return correct weekdays for multiple Danish full names", () => {
    expect(getRRuleWeekdaysByFullDanishName("Mandag Tirsdag")).toEqual([
      RRule.MO,
      RRule.TU,
    ]);
    expect(getRRuleWeekdaysByFullDanishName("Onsdag Torsdag Fredag")).toEqual([
      RRule.WE,
      RRule.TH,
      RRule.FR,
    ]);
    expect(getRRuleWeekdaysByFullDanishName("Lørdag Søndag")).toEqual([
      RRule.SA,
      RRule.SU,
    ]);
    expect(getRRuleWeekdaysByFullDanishName("Torsdag Søndag")).toEqual([
      RRule.TH,
      RRule.SU,
    ]);
    expect(getRRuleWeekdaysByFullDanishName("Mandag Søndag")).toEqual([
      RRule.MO,
      RRule.SU,
    ]);
    expect(getRRuleWeekdaysByFullDanishName("asdfasdf")).toBeNull();
    expect(getRRuleWeekdaysByFullDanishName("")).toBeNull();
    expect(
      getRRuleWeekdaysByFullDanishName(
        "Mandag Tirsdag Onsdag Torsdag Fredag Lørdag Søndag",
      ),
    ).toEqual([
      RRule.MO,
      RRule.TU,
      RRule.WE,
      RRule.TH,
      RRule.FR,
      RRule.SA,
      RRule.SU,
    ]);
    expect(getRRuleWeekdaysByFullDanishName("Mandag Mandag")).toEqual([
      RRule.MO,
    ]);
  });
});

describe("getAgeAndRankFromClassName", () => {
  const cases = {
    "minimum 3. kyu": {
      rankRange: { min: -3, max: null },
      ageRange: { min: null, max: null },
    },
    "minimum 3. Kyu": {
      rankRange: { min: -3, max: null },
      ageRange: { min: null, max: null },
    },
    "Minimum 1. Kyu": {
      rankRange: { min: -1, max: null },
      ageRange: { min: null, max: null },
    },
    "2. kyu og højere (fra 15 år og op)": {
      rankRange: { min: -2, max: null },
      ageRange: { min: 15, max: null },
    },
    "til og med 7. kyu": {
      rankRange: { min: -10.5, max: -7 },
      ageRange: { min: null, max: null },
    },
    "Kobudo (minimum 15 år og 6. kyu)": {
      rankRange: { min: -6, max: null },
      ageRange: { min: 15, max: null },
    },
    "Gradueringstræning 10.-5. kyu": {
      rankRange: { min: -10, max: -5 },
      ageRange: { min: null, max: null },
    },
    "Børn - Begynder til orange med streg (9. mon)": {
      rankRange: { min: null, max: -19 },
      // TODO: Let the caller say what a børn is
      ageRange: { min: null, max: null },
    },
    "Børn - Fra blåt bælte (8. mon) og op": {
      rankRange: { min: -18, max: -11 },
      // TODO: Let the caller say what a børn is
      ageRange: { min: null, max: null },
    },
    "Voksne, +14 år, Begyndere, 10.-9. kyu": {
      rankRange: { min: -10.5, max: -9 },
      ageRange: { min: 14, max: null },
    },
    "6., 5., 4. og 3. kyu": {
      rankRange: { min: -6, max: -3 },
      ageRange: { min: null, max: null },
    },
    "Voksenhold fra 4. kyu": {
      rankRange: { min: -4, max: null },
      ageRange: { min: null, max: null },
    },
    "Åbent katahold (fra 15 år og op)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 15, max: null },
    },
    "5-9-årige - Forældre- og børnehold": {
      rankRange: { min: null, max: -21 },
      ageRange: { min: 5, max: 9 },
    },
    "8-13-årige - Børnehold": {
      rankRange: { min: null, max: -11 },
      ageRange: { min: 8, max: 13 },
    },
    "13-18-årige - Juniorhold": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 13, max: 18 },
    },
    "Børn, 8-14 år, Begyndere, 10.-9. mon": {
      rankRange: { min: -20.5, max: -19 },
      ageRange: { min: 8, max: 14 },
    },
    "6-3. kyu": {
      rankRange: { min: -6, max: -3 },
      ageRange: { min: null, max: null },
    },
    "10-7. kyu": {
      rankRange: { min: -10, max: -7 },
      ageRange: { min: null, max: null },
    },
    "2. kyu/sort": {
      rankRange: { min: -2, max: null },
      ageRange: { min: null, max: null },
    },
    "Kumite (alle grader)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: null, max: null },
    },
    "Tiger 7-9 år 10-6 kyu junior(nye+let øvede)": {
      rankRange: { min: null, max: -16 },
      ageRange: { min: 7, max: 9 },
    },
    "Drager 10-13 år 10-6 kyu junior(nye+let øvede)": {
      rankRange: { min: -20, max: -16 },
      ageRange: { min: 10, max: 13 },
    },
    "Cobra 9-13 år 6-4 kyu": {
      rankRange: { min: -6, max: -4 },
      ageRange: { min: 9, max: 13 },
    },
    "KIREI +13 år 10-6 kyu(nye+let øvede)": {
      rankRange: { min: -10, max: -6 },
      ageRange: { min: 13, max: null },
    },
    "Hattasu 13-99 år 5-4 kyu": {
      rankRange: { min: -5, max: -4 },
      ageRange: { min: 13, max: null },
    },
    "Panter 4-6 år(nye+let øvede)": {
      rankRange: { min: null, max: null },
      ageRange: { min: 4, max: 6 },
    },
    "NINTAI +13 år 1 kyu-Dan": {
      rankRange: { min: -1, max: null },
      ageRange: { min: 13, max: null },
    },
    "1. dan og op": {
      rankRange: { min: 0, max: null },
      ageRange: { min: null, max: null },
    },
    "Sortbælter 1.-3. dan": {
      rankRange: { min: 0, max: 2 },
      ageRange: { min: null, max: null },
    },
    "Børn, over 5 kyu": {
      rankRange: { min: -15, max: -11 },
      ageRange: { min: null, max: null },
    },
    "Hold 10, Begyndere 6–7 år": {
      rankRange: { min: null, max: null },
      ageRange: { min: 6, max: 7 },
    },
    "Voksne (14-)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 14, max: null },
    },
    "Nye og let øvede – 8-7 kyu": {
      rankRange: { min: -10.5, max: -7 },
      ageRange: { min: null, max: null },
    },
    "Øvede – 6. kyu og op": {
      rankRange: { min: -6, max: null },
      ageRange: { min: null, max: null },
    },
    "Sortbælter, 2. dan og op": {
      rankRange: { min: 1, max: null },
      ageRange: { min: null, max: null },
    },
    "Dan-hold": {
      rankRange: { min: 0, max: null },
      ageRange: { min: null, max: null },
    },
    // Not a dan grade
    "Jundokan Danmark hold": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: null, max: null },
    },
    "RIKAI +13 år 3-2-1kyu": {
      rankRange: { min: -3, max: -1 },
      ageRange: { min: 13, max: null },
    },
    "SIHRU holdet er for 40+....": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 40, max: null },
    },
    "9. kyu (fra 15 år) samt 8. og 7. kyu (alle aldre)": {
      rankRange: { min: -9, max: -7 },
      ageRange: { min: null, max: null },
    },
    "Voksne, +14 år, Øvede, 4. kyu +": {
      rankRange: { min: -4, max: null },
      ageRange: { min: 14, max: null },
    },
    "Minimum 10. kyu (til og med 14 år og min. 10. kyu)": {
      rankRange: { min: -10, max: null },
      ageRange: { min: null, max: 14 },
    },
    "Kiddz, 3-5 år": {
      rankRange: { min: null, max: null },
      ageRange: { min: 3, max: 5 },
    },
    "Børn og unge (til og med 14 år og min. 10. kyu)": {
      rankRange: { min: -10, max: null },
      ageRange: { min: null, max: 14 },
    },
    Øvede: {
      rankRange: { min: -10, max: null },
      ageRange: { min: null, max: null },
    },
    "Begyndere og letøvede": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: null, max: null },
    },
    "Begyndere og øvede": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: null, max: null },
    },
    "Begynder – 9. kyu": {
      rankRange: { min: -10.5, max: -9 },
      ageRange: { min: null, max: null },
    },
    "Øvet (8. kyu og op)": {
      rankRange: { min: -8, max: null },
      ageRange: { min: null, max: null },
    },
  };
  for (const [input, expected] of Object.entries(cases)) {
    it(input, () =>
      expect(getAgeAndRankFromClassName(input)).toEqual(expected),
    );
  }
});

const timeToParts = (d: Date) => [d.getHours(), d.getMinutes(), d.getSeconds()];
describe("safeParseTimeRange should parse correctly", () => {
  const now = new Date();
  const cases = {
    "10:00 - 12:00": { start: [10, 0], end: [12, 0] },
    "10:30 - 12:15": { start: [10, 30], end: [12, 15] },
    "10:00 - 12:25": { start: [10, 0], end: [12, 25] },
    "10:35 - 12:00": { start: [10, 35], end: [12, 0] },
    "10:30-12:15": { start: [10, 30], end: [12, 15] },
    "10.30 - 12.15": { start: [10, 30], end: [12, 15] },
    "10:00-12:00": { start: [10, 0], end: [12, 0] },
    "10.00 - 12.00": { start: [10, 0], end: [12, 0] },
    "10.00-12.00": { start: [10, 0], end: [12, 0] },
    "10 - 12": { start: [10, 0], end: [12, 0] },
    "10-12": { start: [10, 0], end: [12, 0] },
    "10:00-12": { start: [10, 0], end: [12, 0] },
    "10.30-12.15": { start: [10, 30], end: [12, 15] },
  };
  for (const [input, expected] of Object.entries(cases)) {
    it(`"${input}"`, () => {
      const result = safeParseTimeRange(input, now);
      expect(result).not.toBeNull();
      expect(timeToParts(result!.start)).toEqual([...expected.start, 0]);
      expect(timeToParts(result!.end)).toEqual([...expected.end, 0]);
    });
  }
});
