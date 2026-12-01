import { TZDate } from "@date-fns/tz";
import * as cheerio from "cheerio";
import { readFileSync } from "fs";
import { RRule } from "rrule";
import { describe, expect, it } from "bun:test";
import {
  dwkRanks,
  getAgeAndRankFromClassName,
  getNextStartAndEnd,
  getRankRangeFromBeltColors,
  getRRuleWeekdaysByFullDanishName,
  iogkfRanks,
  jkaRanks,
  ogkkRanks,
  parseClassesSchedulesTree,
  parseHoldsportActivities,
  parseKlubmodulTeamPlan,
  parseMentoclubTrainings,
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

    expect(result).toMatchSnapshot();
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

describe("dan candidates", () => {
  // Preparing for dan: the kyu grades with the last kyu's belt, IOGKF's brown
  // 2. kyu to 1. kyu, or else 1. kyu
  it("in the club's belts", () => {
    expect(
      getAgeAndRankFromClassName("Dan kandidater (Udvalgte datoer)", {
        federation: "iogkf",
      }).rankRange,
    ).toEqual({ min: -2, max: -1 });
  });
  it("without them", () => {
    expect(getAgeAndRankFromClassName("Dankandidater").rankRange).toEqual({
      min: -1,
      max: -1,
    });
  });
});

describe("getRankRangeFromBeltColors with IOGKF belts", () => {
  // A colour is the kyu grades: yellow is 8. kyu and 7. kyu, not the
  // children's 7. ho kyu, a track of its own
  it.each([
    ["Gul", { min: -8, max: -7 }],
    ["Hvidt bælte", { min: -10.5, max: -9 }],
    ["Brun/Sort bælter", { min: -2, max: 0 }],
    ["Fra grønt bælte og opefter", { min: -4, max: 0 }],
  ])("%s", (className, expected) => {
    expect(getRankRangeFromBeltColors(className, iogkfRanks)).toEqual(expected);
  });
});

describe("parseClassesSchedulesTree", async () => {
  it("should handle frederiksberg-karateskole HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("frederiksbergkarateskole.dk.html")),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(parsedSchedules).toMatchSnapshot();
  });

  it("should handle kakushin.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("kakushin.dk.html")),
      new Date("2026-11-30T00:30:00.000Z"),
    );
    expect(parsedSchedules).toMatchSnapshot();
  });

  it("should handle bskarate.dk HTML structure", async () => {
    const parsedSchedules = parseClassesSchedulesTree(
      renderTextTree(fixture("bskarate.dk.html")),
      new Date("2026-11-27T00:30:00.000Z"),
    );
    expect(parsedSchedules).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle kalundborgkarate.mento.club HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("kalundborgkarate.mento.club.html"),
      new Date("2026-11-30T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle faxekarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("faxekarate.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
      { federation: "ogkk" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle ringstedshotokan-jka.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ringstedshotokan-jka.dk.html"),
      new Date("2026-11-30T00:30:00.000Z"),
      { federation: "jka" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle tstkarateskole.dk Holdsport activities", async () => {
    // Reminders after a session's name are dropped: "Fri træning -
    // tilmelding pårkævet!"
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("tstkarateskole.dk-activities.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "dwk" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle hkk.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("hkk.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { monGrades: false, federation: "jks" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle praestoekarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("praestoekarate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Træning", federation: "ogkk" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
  });
  it("should handle budo-city.dk HTML structure", async () => {
    // Only the timetable widget: the page has offers and opening hours too
    const parsedSchedules = renderClasses(
      cheerio.load(fixture("budo-city.dk.html"))(".qodef-qi-business-hours"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle nippon-karate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("nippon-karate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle tokon.mento.club HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("tokon.mento.club.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle halsnaeskaratedo.mento.club HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("halsnaeskaratedo.mento.club.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle budokan-solrod.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("budokan-solrod.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "jka" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle holbaek-karate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("holbaek-karate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle ishojkarateklub.dk-29825 HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ishojkarateklub.dk-29825.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { className: "Børn Grp. 1" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle ishojkarateklub.dk-87742 HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("ishojkarateklub.dk-87742.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { className: "Karate for alle" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle kaigankarate.net HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("kaigankarate.net.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle horsholmkarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("horsholmkarate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "jks" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle karate-do-gentofte.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("karate-do-gentofte.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle 2100-shotokan.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("2100-shotokan.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle akd.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("akd.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle bosatsu.dk-mellemholdet HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("bosatsu.dk-mellemholdet.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Mellemholdet" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle bosatsu.dk-juniorholdet HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("bosatsu.dk-juniorholdet.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Juniorholdet" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle shotokan.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("shotokan.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle vordingborg-karate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("vordingborg-karate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle braedstrup-shotokan.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("braedstrup-shotokan.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle glostrupkarateklub.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("glostrupkarateklub.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-minikarate-5-7-aar HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("saikoodense.dk-minikarate-5-7-aar.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "MiniKarate 5-7 år", monGrades: false, federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-boernehold-8-14-aar HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("saikoodense.dk-boernehold-8-14-aar.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Børnehold 8-14 år", monGrades: false, federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-voksenhold-fra-15-aar HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("saikoodense.dk-voksenhold-fra-15-aar.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Voksenhold fra 15 år", monGrades: false, federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-karate-og-kaffe-fra-65-aar HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("saikoodense.dk-karate-og-kaffe-fra-65-aar.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      {
        unnamed: "Karate og Kaffe fra 65 år",
        monGrades: false,
        federation: "skif",
      },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-ekstra-traening HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("saikoodense.dk-ekstra-traening.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Ekstra træning", monGrades: false, federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-kampteknik-og-sparringshold-fra-15-aar HTML structure", async () => {
    // The page leaves out its day, which the front page's card gives
    const $ = cheerio.load(
      fixture("saikoodense.dk-kampteknik-og-sparringshold-fra-15-aar.html"),
    );
    $("body").prepend($("<p>").text("Lørdag"));
    const parsedSchedules = renderClasses(
      $("body"),
      new Date("2026-12-01T00:30:00.000Z"),
      {
        unnamed: "Kampteknik og Sparringshold fra 15 år",
        monGrades: false,
        federation: "skif",
      },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-elitehold HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("saikoodense.dk-elitehold.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Elitehold", monGrades: false, federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle gribskovkarate.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("gribskovkarate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle broederupkarate.dk-kidshold HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("broederupkarate.dk-kidshold.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "ogkk" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle broederupkarate.dk-juniorhold HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("broederupkarate.dk-juniorhold.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "ogkk" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle broederupkarate.dk-voksenhold HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("broederupkarate.dk-voksenhold.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "ogkk" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle vhjermitslev.dk HTML structure", async () => {
    // The one class is named by a sentence: "Vi træner i Lunden onsdage kl.
    // 17.00 - 18.30"
    const parsedSchedules = renderClasses(
      fixture("vhjermitslev.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { className: "Træning" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle jeffspeakman.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("jeffspeakman.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle amagerkarateskole.dk Holdsport activities", async () => {
    const parsedSchedules = parseHoldsportActivities(
      JSON.parse(fixture("amagerkarateskole.dk-activities.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle kyokushin-karate.dk-teamoverviewplan HTML structure", async () => {
    const parsedSchedules = parseKlubmodulTeamPlan(
      fixture("kyokushin-karate.dk-teamoverviewplan.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle karatedokyohan.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("karatedokyohan.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle hoyokarate-horsens.dk HTML structure", async () => {
    // The schedule's times are unnamed: "Tirsdag: 18:15-21:00"
    const parsedSchedules = renderClasses(
      fixture("hoyokarate-horsens.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { unnamed: "Træning" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle bushi.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("bushi.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "jks" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle musashi.dk mento.club trainings", async () => {
    // Five weeks of team trainings, recurring weekly per team; events (team
    // -1) aren't classes
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("musashi.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle slagelsekarate.dk mento.club trainings", async () => {
    // Cancelled sessions over the holidays are struck out ("fc-vacation"):
    // "Basishold (ferie)". The tooltips name the instructors
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("slagelsekarate.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle tokon.mento.club mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("tokon.mento.club-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle budokankaratesolroed.mento.club mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("budokankaratesolroed.mento.club-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "jka" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle 2100-shotokan.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("2100-shotokan.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle akd.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("akd.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle bosatsu.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("bosatsu.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle shotokan.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("shotokan.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle vordingborg-karate.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("vordingborg-karate.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle braedstrup-shotokan.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("braedstrup-shotokan.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle kalundborgkarate.mento.club mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("kalundborgkarate.mento.club-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle halsnaeskaratedo.mento.club mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("halsnaeskaratedo.mento.club-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle holbaek-karate.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("holbaek-karate.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle glostrupkarateklub.dk mento.club trainings", async () => {
    const parsedSchedules = parseMentoclubTrainings(
      JSON.parse(fixture("glostrupkarateklub.dk-trainings.json")),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "skif" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle aarhus-karateklub.dk HTML structure", async () => {
    const parsedSchedules = renderClasses(
      fixture("aarhus-karateklub.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle roendekarate.dk HTML structure", async () => {
    // The weekly times, not the dated sessions above them: "02. dec 2026 -
    // 17:00 - 18:00 - Hold 1 (begyndere)"
    const parsedSchedules = renderClasses(
      fixture("roendekarate.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
  });
  it("should handle silkeborgkarateskole.dk HTML structure", async () => {
    // A card per class, of labelled rows: ["Tid", "17:30 - 18:45"], ["Karate
    // Tweens II", "Børn (11 – 15 år.)"], ["Grad", "6. ho - 1. kyu"],
    // ["Instruktør", "Mikael Bugge Andreasen"]
    const parsedSchedules = renderClasses(
      fixture("silkeborgkarateskole.dk.html"),
      new Date("2026-12-01T00:30:00.000Z"),
      { federation: "iogkf" },
    );
    expect(
      parsedSchedules.sort(
        (a, b) => a.nextStart.getTime() - b.nextStart.getTime(),
      ),
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
    ).toMatchSnapshot();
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
      rankRange: { min: -10.5, max: -6 },
      ageRange: { min: 13, max: null },
    },
    "Mini-budo (5 - 7 år) ØVEDE": {
      rankRange: { min: -20, max: -11 },
      ageRange: { min: 5, max: 7 },
    },
    "Katahold for børn (+ 7 KYU)": {
      rankRange: { min: -17, max: -11 },
      ageRange: { min: null, max: null },
    },
    "Kata (+ 5 kyu)": {
      rankRange: { min: -5, max: null },
      ageRange: { min: null, max: null },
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

describe("getNextStartAndEnd", () => {
  it("keeps a class's Danish time across the end of summer time", () => {
    // Friday in summer time; the class is on Mondays at 17:00, after the
    // clocks go back on Sunday 25 October
    const now = new Date("2026-10-23T10:00:00.000Z");
    const timeRange = safeParseTimeRange("17:00-18:30", now)!;
    expect(getNextStartAndEnd(timeRange, RRule.MO, now)).toEqual({
      nextStart: new Date("2026-10-26T16:00:00.000Z"),
      nextEnd: new Date("2026-10-26T17:30:00.000Z"),
    });
  });
  it("is the next week's class once today's has started", () => {
    const now = new Date("2026-12-07T16:30:00.000Z");
    const timeRange = safeParseTimeRange("17:00-18:30", now)!;
    expect(getNextStartAndEnd(timeRange, RRule.MO, now).nextStart).toEqual(
      new Date("2026-12-14T16:00:00.000Z"),
    );
  });
});

// The time of day in Danish time, as clubs give it
const timeToParts = (date: Date) => {
  const d = new TZDate(date, "Europe/Copenhagen");
  return [d.getHours(), d.getMinutes(), d.getSeconds()];
};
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
