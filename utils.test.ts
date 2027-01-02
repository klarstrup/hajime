import { TZDate } from "@date-fns/tz";
import * as cheerio from "cheerio";
import { readFileSync } from "fs";
import { RRule } from "rrule";
import { describe, expect, it } from "bun:test";
import type {
  ListedEvent,
  ParseClassesOptions,
  TribeEvent,
} from "./utils.server";
import {
  afterBreaks,
  afterSchoolHolidays,
  danishHolidays,
  likelyBreak,
  throughHoliday,
  trainingsInBreaks,
  ageFromAgeGroups,
  isBreak,
  canBeSameCamp,
  canBeSamePlace,
  danishTime as fromDanishTime,
  fillEmbeds,
  compareEventTitles,
  isForListing,
  isGenericTitle,
  mostUsedTitle,
  namesBoth,
  shareName,
  withoutClasses,
  withDaysJoined,
  withoutRepeatedPlaceParts,
  withoutPageTagline,
  withoutOwnDate,
  internationalChampionship,
  getAgeAndRankFromClassName,
  getNextStartAndEnd,
  getRankRangeFromBeltColors,
  getRRuleWeekdaysByFullDanishName,
  groupEvents,
  groupLocations,
  facebookNextPage,
  parseEventsTable,
  parsePiranyaEvents,
  parseViborgKampsportEvents,
  parseFacebookEvents,
  parseFitplan,
  parseIcsEvents,
  parseHoldsportActivities,
  parseHoldsportCalendar,
  parseHoldsportEvents,
  parseKlubmodulCalendar,
  parseKlubmodulTeamPlan,
  parseMentoclubTrainings,
  parseOrganizationSchedule,
  parseTribeEvents,
  parseDatedListEvents,
  parseNemtilmeldEvents,
  parseYearListEvents,
  LiveView,
  renderClasses,
  renderLiveReplies,
  renderTextTree,
  safeParseTimeRange,
  tidyTitle,
} from "./utils.server";
import {
  danishYearAndMonth,
  dwkRanks,
  iogkfRanks,
  jkaRanks,
  ogkkRanks,
  skifRanks,
} from "./utils";
import { cleanClassName } from "./app/hold/HoldListContents";
import { withoutMisdatedCopies } from "./sources/sourceUtils";

// The day the fixtures were fetched around, for their classes' next times
const now = new Date("2026-12-01T00:30:00.000Z");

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
  it("should space a time from the name after it", () => {
    const html = "<li><b>07.00-08.00</b>7 AM club</li>";
    expect(renderTextTree(html)).toEqual(["07.00-08.00 7 AM club"]);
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
  it("training for the grading", () => {
    expect(
      getAgeAndRankFromClassName("Dangradueringstræning", {
        federation: "skif",
      }).rankRange,
    ).toEqual({ min: -3, max: -1 });
  });
  // A kyu grade named, and the dan grades with it
  it.each([
    ["For 1.Kyu Børn Træning til dan-graduering", { min: -1, max: -1 }],
    [
      "For 1.Kyu Voksne + Sortbælte Voksne Træning til dan-graduering",
      { min: -1, max: null },
    ],
    [
      "Dangradueringstræning for 1. kyu og dangrader – kun lige uger",
      { min: -1, max: null },
    ],
  ])("%s", (className, expected) => {
    expect(
      getAgeAndRankFromClassName(className, { federation: "iogkf" }).rankRange,
    ).toEqual(expected);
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
  // Pages, read as a whole. Options default, not optional: Bun's it.each
  // takes a parameter the row doesn't fill for a done callback
  it.each<[string, ParseClassesOptions?]>([
    ["frederiksbergkarateskole.dk.html"],
    ["kakushin.dk.html"],
    ["bskarate.dk.html"],
    ["farumkyokushin.dk.html"],
    ["kenzoku-karate.dk.html"],
    ["roskildekarateklub.dk.html"],
    ["nansensgadekarate.dk.html"],
    ["risskovkarateskole.dk.html"],
    ["aarhus.ashihara.dk.html"],
    ["svendborg-karateskole.dk.html"],
    ["ensopeople.org.html"],
    ["middelfartkarate.dk.html"],
    ["aabenraakarateklub.dk.html"],
    ["graastenkarateklub.dk.html"],
    ["ballerupkyokushin.dk.html"],
    ["billund-if.dk.html"],
    ["aarhusshinkyokushinkarate.dk.html", { className: "Træning" }],
    ["rkos2020.wixsite.com.html"],
    ["egedalkarate.dk.html", { monGrades: false }],
    ["kalundborgkarate.mento.club.html", { federation: "skif" }],
    ["odder-karate.dk.html"],
    ["ak-kbh.dk-holdplan.html"],
    ["faxekarate.dk.html", { federation: "ogkk" }],
    ["juelsmindekarate.dk.html"],
    // A timetable grid: weekdays across the top, times down the side
    ["amagerkarate.dk.html", { monGrades: false }],
    // Weekdays across the top, each cell a class with its grades and time
    ["hongkarate.dk.html", { monGrades: false }],
    // Teams down the side, weekdays across the top, a time and instructor in
    // each cell
    ["hokuto.dk.html"],
    ["ringstedshotokan-jka.dk.html", { federation: "jka" }],
    // Hold 1 is "midlertidigt lukket", so it's left out
    ["helsingorkarate.dk.html"],
    ["roedovrekarateskole.dk.html", { monGrades: false }],
    // "Lørdag: 10:00 - 11:00 (kamptræning)" names its own class
    ["aarhus-karate-skole.dk.html", { monGrades: false }],
    // "Mandag kl. 17.30 til kl. 18.30: nye og let øvede – 8-7 kyu": the
    // name comes after the schedule
    ["silkeborgkarateklub.dk.html", { monGrades: false }],
    // A team, then its times with the level after a full stop: "Mini karate
    // 5 – 7 år" > "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
    ["karate-akademi.dk.html"],
    // A team introducing its times: "Børnehold (lille sal i stueetagen):" >
    // "Mandag: 17:30 – 19:00 Fællestræning begge hold", "Onsdag: 17:30 – 18:30"
    ["mujin-kai.dk.html"],
    ["shinken.dk.html"],
    ["hgfhammel.dk.html", { monGrades: false }],
    ["hkk.dk.html", { monGrades: false, federation: "jks" }],
    // With the club's age groups: "Børnehold (fra 7 år)" is 7-10,
    // "Ungdomshold (fra 11 år)" 11-17
    [
      "karatekbh.dk.html",
      {
        ages: {
          mini: { min: 4, max: 6 },
          børn: { min: 7, max: 10 },
          ungdom: { min: 11, max: 17 },
          voksne: { min: 18, max: null },
        },
      },
    ],
    ["praestoekarate.dk.html", { unnamed: "Træning", federation: "ogkk" }],
    ["stevnskarateklub.dk.html", { federation: "ogkk" }],
    ["karateklubben.dk.html", { federation: "iogkf" }],
    [
      "syddjurskarateskole.dk.html",
      {
        federation: "iogkf",
        ages: { børn: { min: 6, max: 10 }, ungdom: { min: 11, max: null } },
      },
    ],
    ["karateskole.dk.html", { federation: "iogkf" }],
    // Times without names or ends, for children and adults together:
    // "Mandag kl. 17.00"
    [
      "thorskarate.dk-traening.html",
      { unnamed: "Træning", federation: "iogkf" },
    ],
    ["gojuryu.dk.html", { federation: "iogkf" }],
    ["karateklub.dk-voksne.html", { federation: "iogkf" }],
    ["karateklub.dk-boern.html", { federation: "iogkf" }],
    ["ashiharahadsund.dk.html"],
    ["ashihara-sonderborg.dk.html"],
    ["viborgkampsport.dk-boern.html", { team: "Børnehold" }],
    ["viborgkampsport.dk-juniorer.html", { team: "Juniorhold" }],
    ["viborgkampsport.dk-voksne.html", { team: "Voksenhold" }],
    ["nippon-karate.dk.html"],
    ["tokon.mento.club.html"],
    ["halsnaeskaratedo.mento.club.html"],
    // A mento.club site's facts about the club, under its welcome
    ["herningkarateklub.dk.html"],
    // School years for ages, "Børn 1. klasse til og med 3. klasse", and not
    // the dated days above: "Onsdag den 2. december: graduering … kl. 17-18"
    ["roninkarate.dk.html"],
    // Not the menu's links under its "Instruktører" for instructors
    ["shurite.dk-traeningstider.html"],
    // Titled instructors after a bar: "Tirsdag 17:00-18:00 | Shusenshi Kim/
    // Shusenshi Josephine"
    ["esbjerg-karate.dk-traeningstider.html"],
    // A table's header in <thead>, over its rows in <tbody>, a sentence about
    // the head instructor below it, and the times again in the footer:
    // "Børnehold: tirsdag og torsdag kl. 17.00–18.00"
    [
      "esbjerg-karate.dk-traeningstider-2027.html",
      { ages: { børn: { min: 6, max: 12 } } },
    ],
    // A price, a season and the instructor's role beside the time: "500
    // kr./halvårligt", "10 august 2026 til medio juni 2027", "Chefinstruktør"
    ["bujutsukan.dk-holstebro.html"],
    ["bujutsukan.dk-kerteminde.html"],
    // A team named with a note, its times in a table beside its prices:
    // "BØRNEHOLDET (Børn 8 – 14 år. Nybegyndere og øvede)"
    [
      "bujutsukan.dk-vinderup.html",
      {
        ages: {
          junior: { min: 15, max: null },
          voksne: { min: 15, max: null },
        },
      },
    ],
    ["hkks.dk.html", { federation: "skif" }],
    // A team's grades in a sentence under its name: "Teknisk
    // Udvalgstræning" > "Sortbælter (3. dan +)."
    ["karatenord.dk-traeningen.html"],
    // A note after the time: "(9-14 år): lørdag kl. 09:30–11:00 (ulige uger)"
    ["tokugawa-karate.dk.html", { federation: "skif" }],
    ["shinto.dk-teams.html", { federation: "skif" }],
    // The hall beside the time isn't a name: "kl. 18:00 - 19:30, Ørbæk
    // Midtpunkt, Hal 2."
    [
      "nyborgshotokan.dk-traeningstider.html",
      { federation: "skif", unnamed: "Karate" },
    ],
    ["ekikinkarate.mento.club.html"],
    ["kaizenkarate.dk.html"],
    ["asiasportcenter.dk-karate.html"],
    // Under "Seneste nyt": "Fast træning" > "mandage og onsdage fra kl. 17- 18"
    ["brondbykarate.dk.html"],
    ["taarnbykarateklub.dk-traeningstider.html"],
    ["sydkystenskarateklub.dk.html"],
    ["seiki-karate.dk.html"],
    ["kofukan.dk-hold_tider.html"],
    ["hinnerup-karate.dk-traeningstider.html"],
    // Ages as "Voksne (>15 år)"
    ["karatehelsingor.dk.html"],
    ["sgrkarate.dk-traeningstider.html"],
    ["nyborgkarateklub.dk.html"],
    // A bulleted list of what the adults get ("- Selvforsvar") above their
    // times doesn't name them
    ["karate-klubben.dk.html"],
    ["lyngbykarate.dk-hold.html"],
    // Teams labelled by their ages: "Børnehold: Alder 7 – 12 år"
    ["karatebornholm.dk.html", { federation: "jka" }],
    ["fredericia-karate.dk.html"],
    // A grid for each team in one table: "Karate Kids (7-9 år)", "Tirsdag",
    // "Torsdag", … over "Alle uger", "17.00-17.45", "17.00-17.45", …
    ["galten-skovby-karate.dk-hold.html"],
    // A card of labelled rows, "Alder", "Dage & tider", under the team's name
    // in the block before: "Børn/Juniorer (6–14 år)"
    ["sabaki.dk-hold-born-juniorer.html"],
    ["sabaki.dk-hold-konkurrenceholdet.html"],
    // A label of times before a team's level, "Træningstider begyndere:
    // Tirsdag og torsdag kl. 17:30-18:15", and a slip: "kl. 18.100 - 19.40"
    ["karate-aalborg.dk-hold.html"],
    // A Zyro site's embed, filled in from the page's data: "MANDAG &
    // TORSDAG" > "16.30–17.15" > "Mini Ninja 1 + Mini Ninja 2". The page
    // has this year's plan and next year's, drawn in SVG, and gives both; its
    // loader picks one by the date
    ["shoshinkarate.dk-traeningstider.html"],
    // Times with commas, "Børn der er fyldt 8 år træner mandag og onsdag
    // 17,00 til 18,00", and "Minikarate er fra kl. 17,00 til kl 18,00"
    ["shingoryu.dk-naestved.html"],
    // A table with a day column, the team's lines in its cells ("Kamptræning",
    // "Juniorer") and its weeks in the day's ("Lørdag (Lige uger)"), times
    // with commas ("10,00 - 11,00"), one split over two elements
    ["shingoryu.dk-nakskov-traeningstider.html"],
    ["budokan-solrod.dk.html", { federation: "jka" }],
    ["holbaek-karate.dk.html", { federation: "skif" }],
    ["ishojkarateklub.dk-29825.html", { className: "Børn Grp. 1" }],
    ["ishojkarateklub.dk-87742.html", { className: "Karate for alle" }],
    ["kaigankarate.net.html"],
    ["horsholmkarate.dk.html", { federation: "jks" }],
    ["karate-do-gentofte.dk.html"],
    ["2100-shotokan.dk.html", { federation: "skif" }],
    ["akd.dk.html"],
    ["bosatsu.dk-mellemholdet.html", { unnamed: "Mellemholdet" }],
    ["bosatsu.dk-juniorholdet.html", { unnamed: "Juniorholdet" }],
    ["shotokan.dk.html"],
    ["vordingborg-karate.dk.html"],
    ["braedstrup-shotokan.dk.html"],
    ["glostrupkarateklub.dk.html", { federation: "skif" }],
    [
      "saikoodense.dk-minikarate-5-7-aar.html",
      { team: "MiniKarate 5-7 år", monGrades: false, federation: "skif" },
    ],
    [
      "saikoodense.dk-boernehold-8-14-aar.html",
      { team: "Børnehold 8-14 år", monGrades: false, federation: "skif" },
    ],
    [
      "saikoodense.dk-voksenhold-fra-15-aar.html",
      { team: "Voksenhold fra 15 år", monGrades: false, federation: "skif" },
    ],
    [
      "saikoodense.dk-karate-og-kaffe-fra-65-aar.html",
      {
        team: "Karate og Kaffe fra 65 år",
        monGrades: false,
        federation: "skif",
      },
    ],
    [
      "saikoodense.dk-ekstra-traening.html",
      { team: "Ekstra træning", monGrades: false, federation: "skif" },
    ],
    [
      "saikoodense.dk-elitehold.html",
      { team: "Elitehold", monGrades: false, federation: "skif" },
    ],
    ["gribskovkarate.dk.html", { federation: "skif" }],
    ["broederupkarate.dk-kidshold.html", { federation: "ogkk" }],
    ["broederupkarate.dk-juniorhold.html", { federation: "ogkk" }],
    ["broederupkarate.dk-voksenhold.html", { federation: "ogkk" }],
    // The one class is named by a sentence: "Vi træner i Lunden onsdage kl.
    // 17.00 - 18.30"
    ["vhjermitslev.dk.html", { className: "Træning" }],
    ["jeffspeakman.dk.html"],
    ["karatedokyohan.dk.html"],
    // The schedule's times are unnamed: "Tirsdag: 18:15-21:00"
    ["hoyokarate-horsens.dk.html", { unnamed: "Træning" }],
    ["bushi.dk.html", { federation: "jks" }],
    ["aarhus-karateklub.dk.html"],
    // The weekly times, not the dated sessions above them: "02. dec 2026 -
    // 17:00 - 18:00 - Hold 1 (begyndere)"
    ["roendekarate.dk.html"],
    // A card per class, of labelled rows: ["Tid", "17:30 - 18:45"], ["Karate
    // Tweens II", "Børn (11 – 15 år.)"], ["Grad", "6. ho - 1. kyu"],
    // ["Instruktør", "Mikael Bugge Andreasen"]
    ["silkeborgkarateskole.dk.html", { federation: "iogkf" }],
    ["odensekarate.dk.html"],
    ["randerskarateskole.dk.html"],
    ["ashihara-frederiksberg.dk.html"],
    // "16.30 - 17.30 | Børn, 10. kyu" > "Dojo 2 Instruktører: Amanda
    // Hesselberg / …"
    ["kbhkarateklub.dk.html", { federation: "iogkf" }],
    // A block naming each team before its times: [["brun-sort", "(fra 8/10
    // år)"], "mandag+onsdag 19:30-21:00"]
    ["taastrup-karate.tik.dk.html", { federation: "skif" }],
    // Several classes to a line: "16:15-17:00 - Mini Karate Børn fra 4 år
    // til 7 år 17:00-18:00 - Begyndere børn fra 8 år"
    ["sedokan-karate.dk.html", { federation: "skif", monGrades: false }],
    // A card per team: its name block, then a block of its times:
    // [["Minikarate", ["Børn 6-8 år"]], [["Tirsdag", "Kl. 17:30 - 18:30"], …]]
    ["lystrup-shotokan.dk.html", { federation: "skif", monGrades: false }],
    // A weekday table, Sunday's note spanning its rows
    ["vejen-karate.dk.html", { federation: "skif", monGrades: false }],
    // A heading of the page's title run into its author and the time it was
    // posted: "Træningstideradmin 2020-08-21T23:37:56+02:00"
    ["kenpo.dk-traeningstider.html"],
    // A team's name, a full stop, then its days and times: "- Ninja kids 3-5
    // år. Tirsdag og Torsdag 18:00 - 19:00", under a "Dojo.:" label
    ["ringkobingkarate.webnode.dk-om-klubben.html"],
    // Times with "til" under their weekday, and the room after the name:
    // "18:00 til 19:30 Voksen (ca. 15 år og opefter) Stor sal"
    ["completekarate.dk-side-23.html"],
    // Its times under a skip link and a question, "Spring til hovedindhold" >
    // "Hvornår?", neither naming them: "Vi træner: Mandag og onsdag kl.
    // 17:15-18:15."
    ["roskildekaratecenter.dk-praktisk-info.html", { unnamed: "Træning" }],
    // Two clubs' columns, one naming its times by the venue's address: "20:00-22:00
    // – Langelinieskole, Holsteingade 41, Østerbro"
    ["shinchukai.dk-klubber.html"],
    ["roedding-karate.dk-kontakt.html", { federation: "skif" }],
    // A table of days and times, "Dag" and "Tid", one start with a stray dot:
    // "17.00.- 19.30"
    ["kamikarateacademy.dk-traeningstider.html", { className: "Træning" }],
    // A Wix page's times under their weekdays: "Tirsdag:" > "18.00-19.00
    // Børn øvet"
    ["hvt380.wixsite.com-traeningstider.html"],
    // The adults' times, and the children's on a page of their own, named
    // by level: "Nye", "Øvede"
    ["frederikshavnbudoklub.dk-karate.html", { federation: "skif" }],
    [
      "frederikshavnbudoklub.dk-boernehold.html",
      {
        federation: "skif",
        team: "Børnehold",
        ages: { børn: { min: 7, max: 13 } },
      },
    ],
  ])("page %s", (name, options = {}) => {
    expect(renderClasses(fixture(name), now, options)).toMatchSnapshot();
  });
  // Klubmodul's team plans (/cms/teamoverviewplan.aspx)
  it.each<[string, ParseClassesOptions?]>([
    ["karateklub.com-teamoverviewplan.html"],
    ["saxkarate.dk-teamoverviewplan.html"],
    ["gladsaxekarateklub.dk-teamoverviewplan.html"],
    ["hillerodkarate.dk-teamoverviewplan.html"],
    ["gentoftekarate.dk-teamoverviewplan.html"],
    ["itosukaidragoer.dk-teamoverviewplan.html"],
    ["undloesekickboxing.klub-modul.dk-teamoverviewplan.html"],
    ["nbudo.klub-modul.dk-teamoverviewplan.html"],
    ["kyokushin-karate.dk-teamoverviewplan.html"],
    ["sportskarate.dk-teamoverviewplan.html"],
    // The description spells out the name: "Børn" > "Børn, 9. ho - 8.kyu"
    ["kbhkarateklub.dk-teamoverviewplan.html", { federation: "iogkf" }],
    // The description gives the ages before the card does: "Børn 8-13
    // årTræning …" on a card for 7 - 60 år
    [
      "sedokan-karate.dk-teamoverviewplan.html",
      { federation: "skif", monGrades: false },
    ],
    [
      "aarhus-shotokan.dk-teamoverviewplan.html",
      { federation: "skif", monGrades: false },
    ],
  ])("Klubmodul team plan %s", (name, options = {}) => {
    expect(
      parseKlubmodulTeamPlan(fixture(name), now, options),
    ).toMatchSnapshot();
  });
  // Holdsport's activities, recurring weekly per team
  it.each<[string, Parameters<typeof parseHoldsportActivities>[2]?]>([
    // Six weeks of training sessions, recurring weekly per team
    ["skanderborgkarateakademi.dk-activities.json"],
    // The club's own training type, and sessions shared by two teams
    [
      "gilleleje-karate.dk-activities.json",
      { trainingColors: ["#06fb00"], monGrades: false },
    ],
    // Sessions for several teams, whose grades come from the team names:
    // "Nye - øvede 9-25år (ingen grad - 6kyu)"
    ["keikokan.dk-activities.json"],
    // One-off seminars and the New Year's training don't recur, so they're
    // left out
    // Its teams by the club's age groups: "Basis børn", "Basis voksne"
    [
      "taifu.dk-activities.json",
      {
        ages: {
          mini: { min: 4, max: 6 },
          børn: { min: 6, max: 14 },
          voksne: { min: 15, max: null },
        },
      },
    ],
    // Reminders after a session's name are dropped: "Fri træning -
    // tilmelding pårkævet!"
    ["tstkarateskole.dk-activities.json", { federation: "dwk" }],
    ["amagerkarateskole.dk-activities.json"],
  ])("Holdsport activities %s", (name, options = {}) => {
    expect(
      parseHoldsportActivities(JSON.parse(fixture(name)), now, options),
    ).toMatchSnapshot();
  });
  // The same clubs' calendars from their pages, recorded weeks later, give
  // the same classes
  it.each<[string, Parameters<typeof parseHoldsportActivities>[2]]>([
    ["gilleleje-karate.dk", { trainingColors: ["#06fb00"], monGrades: false }],
    [
      "taifu.dk",
      {
        ages: {
          mini: { min: 4, max: 6 },
          børn: { min: 6, max: 14 },
          voksne: { min: 15, max: null },
        },
      },
    ],
  ])("Holdsport calendar %s", (club, options) => {
    expect(
      parseHoldsportActivities(
        parseHoldsportCalendar(
          renderLiveReplies(JSON.parse(fixture(`${club}-calendar.json`))),
        ),
        now,
        options,
      ),
    ).toEqual(
      parseHoldsportActivities(
        JSON.parse(fixture(`${club}-activities.json`)),
        now,
        options,
      ),
    );
  });
  it("should leave out a cancelled Holdsport session", () => {
    const activity = (start: string, label: string) => ({
      start,
      end: start.replace("T15", "T17"),
      event_type: 2,
      title: `<div class="inner_event_wrapper"><div><span class="event_time">16.00</span> ${label}</div><div class="team_names">Kamphold</div></div>`,
    });
    expect(
      parseHoldsportActivities(
        [
          activity("2026-12-06T15:00:00Z", "Kamp Træning"),
          activity("2026-12-13T15:00:00Z", "AFLYST: Kamp Træning"),
          activity("2026-12-20T15:00:00Z", "Kamp Træning"),
          activity("2026-12-27T15:00:00Z", "AFLYST: Kamp Træning"),
        ],
        now,
      ).map((c) => c.className),
    ).toEqual(["Kamp Træning"]);
  });
  // Dansk Karate Organisation's timetables: each class on a date of its
  // weekday, and slots in the calendar ("Se DOJO Kalender") left out
  it.each<[string, ParseClassesOptions?]>([
    ["karate.dk-budo-karate-skole.html"],
  ])("Dansk Karate Organisation timetable %s", (name, options = {}) => {
    expect(
      parseOrganizationSchedule(fixture(name), now, options),
    ).toMatchSnapshot();
  });
  // Fitplan timetables, a WordPress plugin
  it.each<[string, ParseClassesOptions?]>([
    ["odensekarateskole.dk.html", { federation: "iogkf" }],
  ])("Fitplan %s", (name, options = {}) => {
    expect(parseFitplan(fixture(name), now, options)).toMatchSnapshot();
  });
  // Klubmodul calendars (/cms/include/api/calendarj.aspx), for clubs whose
  // team plan only lists memberships
  it.each<[string, ParseClassesOptions?]>([
    [
      "karlslundekarate.dk-calendar.json",
      {
        federation: "iogkf",
        ages: {
          børn: { min: 7, max: 14 },
          voksne: { min: 15, max: null },
        },
      },
    ],
  ])("Klubmodul calendar %s", (name, options = {}) => {
    expect(
      parseKlubmodulCalendar(JSON.parse(fixture(name)), now, options),
    ).toMatchSnapshot();
  });
  // mento.club's trainings (/cms/gettrainings)
  it.each<[string, ParseClassesOptions?]>([
    // Five weeks of team trainings, recurring weekly per team; events (team
    // -1) aren't classes
    ["musashi.dk-trainings.json", { federation: "skif" }],
    // Cancelled sessions over the holidays are struck out ("fc-vacation"):
    // "Basishold (ferie)". The tooltips name the instructors
    ["slagelsekarate.dk-trainings.json"],
    // "TOKON Kids (TK)" is the club's 4-6 år
    [
      "tokon.mento.club-trainings.json",
      {
        ages: {
          kids: { min: 4, max: 6 },
          børn: { min: 7, max: 9 },
          ungdom: { min: 10, max: 13 },
          voksne: { min: 14, max: null },
        },
      },
    ],
    ["budokankaratesolroed.mento.club-trainings.json", { federation: "jka" }],
    ["2100-shotokan.dk-trainings.json", { federation: "skif" }],
    ["akd.dk-trainings.json", { federation: "skif" }],
    ["bosatsu.dk-trainings.json"],
    ["shotokan.dk-trainings.json", { federation: "skif" }],
    ["vordingborg-karate.dk-trainings.json"],
    ["braedstrup-shotokan.dk-trainings.json", { federation: "skif" }],
    ["kalundborgkarate.mento.club-trainings.json", { federation: "skif" }],
    ["halsnaeskaratedo.mento.club-trainings.json", { federation: "skif" }],
    ["holbaek-karate.dk-trainings.json", { federation: "skif" }],
    ["glostrupkarateklub.dk-trainings.json", { federation: "skif" }],
  ])("mento.club trainings %s", (name, options = {}) => {
    expect(
      parseMentoclubTrainings(JSON.parse(fixture(name)), now, options),
    ).toMatchSnapshot();
  });

  // A training in Copenhagen time each Tuesday from the 1st of December 2026
  const tuesdays = (title: string, classNames?: string) =>
    [1, 8, 15, 22, 29].map((day) => ({
      title,
      start: `2026-12-${String(day).padStart(2, "0")} 17:00:00`,
      end: `2026-12-${String(day).padStart(2, "0")} 18:00:00`,
      teamid: 1,
      ...(classNames && { classNames }),
    }));
  it.each([
    // A calendar going on through the holidays doesn't say when the club is
    // closed
    [tuesdays("Karate"), {}, {}],
    // One that marks the club's holidays does
    [
      [
        ...tuesdays("Karate"),
        ...tuesdays("Karate (ferie)", "fc-vacation").slice(3),
      ],
      {},
      { breaksGiven: true } as const,
    ],
    // As does a page that says the club keeps the schools' holidays
    [
      tuesdays("Karate"),
      { keepsSchoolHolidays: true as const },
      { breaksGiven: true, keepsSchoolHolidays: true } as const,
    ],
  ])(
    "should say when a mento.club calendar gives the club's breaks",
    (trainings, options, flags) => {
      const [parsed] = parseMentoclubTrainings(
        trainings,
        new Date("2026-11-30T12:00:00+01:00"),
        options,
      );
      expect({
        breaksGiven: parsed.breaksGiven,
        keepsSchoolHolidays: parsed.keepsSchoolHolidays,
      }).toEqual({
        breaksGiven: undefined,
        keepsSchoolHolidays: undefined,
        ...flags,
      });
    },
  );

  it("should handle jutsu.dk HTML structure", async () => {
    // The full schedule; the newcomers' summary above it repeats parts of it
    const $ = cheerio.load(fixture("jutsu.dk.html"));
    const schedule = $("p")
      .filter((_, el) => $(el).text().includes("ØVRIGE TRÆNINGSTIDER"))
      .nextAll();
    expect(renderClasses(schedule, now)).toMatchSnapshot();
  });
  it("should read a week drawn in SVG", async () => {
    // Shoshin's plan from January 2027: the days across the top, and under
    // each a box with a class's name and time
    const $ = cheerio.load(fixture("shoshinkarate.dk-traeningstider.html"));
    fillEmbeds($);
    const time = (date: Date) =>
      date.toLocaleTimeString("da-DK", {
        timeZone: "Europe/Copenhagen",
        hour: "2-digit",
        minute: "2-digit",
      });
    expect(
      renderClasses($('svg[aria-label^="Ugeskema"]'), now).map(
        (c) =>
          `${c.weekday} ${time(c.nextStart)}-${time(c.nextEnd)} ${c.className}`,
      ),
    ).toEqual([
      "MO 16.45-17.30 Mini Ninja 2",
      "MO 17.30-18.15 Børnehold",
      "MO 18.15-19.45 Funktionel træning",
      "TU 18.00-19.00 Karatefundament",
      "TU 19.00-20.00 Kamphold",
      "WE 17.00-20.00 Kata fritræning",
      "TH 16.45-17.30 Mini Ninja 1",
      "TH 17.30-18.30 Mini Ninja 2 + Børnehold",
      "TH 18.30-20.00 Kamphold",
      "SA 09.30-10.15 Dragekrigere 1",
      "SA 10.15-11.15 Dragekrigere 2",
      "SA 11.15-12.45 Kamphold",
      "SU 10.00-13.00 Kata fritræning",
    ]);
  });
  it("should handle odensesportscentrum.dk-karate HTML structure", async () => {
    const $ = cheerio.load(fixture("odensesportscentrum.dk-karate.html"));
    expect(
      renderClasses($(".traeningstider-section").first(), now),
    ).toMatchSnapshot();
  });
  it("should handle grevekarate.dk's season programme", () => {
    // Each team: its name, who it's for, "Træning: Tirsdag 17:15-17:45 &
    // Lørdag 09:30-10:00", then its fees, its trainers and a sign-up link
    const $ = cheerio.load(fixture("grevekarate.dk-side-87160.html"));
    const classes = renderClasses($("body"), now);
    expect(
      classes.map((c) => [
        c.weekday,
        c.className,
        danishTime(c.nextStart),
        c.instructors,
      ]),
    ).toMatchSnapshot();
  });
  it("should handle saeby-judo.dk-karate times list", async () => {
    // Each team is named only by its ages, in brackets between its days and
    // its time: "Mandag og Onsdag (7-12 år) 17:30 - 18:30". The footer has
    // judo's times as well, so only the page's own list
    const $ = cheerio.load(fixture("saeby-judo.dk-karate.html"));
    expect(
      renderClasses(
        $('.usn_cmp_datalist:has(.list-title:contains("Træningstider"))'),
        now,
        { federation: "skif" },
      ).map((c) => [c.weekday, c.className, c.ageRange]),
    ).toEqual([
      ["MO", "7-12 år", { min: 7, max: 12 }],
      ["WE", "7-12 år", { min: 7, max: 12 }],
      ["MO", "13+ år", { min: 13, max: null }],
      ["WE", "13+ år", { min: 13, max: null }],
    ]);
  });
  it("should handle thgu.dk-sport-og-fritid karate section", async () => {
    // The sports association's page has every sport; karate's section labels
    // its times: "Træningstid: mandag og fredag kl. 17.15-20.15 i Minihallen"
    const $ = cheerio.load(fixture("thgu.dk-sport-og-fritid.html"));
    expect(renderClasses($("#karate"), now)).toMatchSnapshot();
  });
  it("should handle skovbokarate.dk schedule cards", async () => {
    // Each card has its number, the age or level above the team's name, and a
    // level with its own time under it: "Begyndere onsdag 18.00—19.00"
    const $ = cheerio.load(fixture("skovbokarate.dk.html"));
    expect(
      renderClasses($(".schedule-row"), now, { federation: "ogkk" }),
    ).toMatchSnapshot();
  });
  it("should handle budo-city.dk HTML structure", async () => {
    // Only the timetable widget: the page has offers and opening hours too
    expect(
      renderClasses(
        cheerio.load(fixture("budo-city.dk.html"))(".qodef-qi-business-hours"),
        now,
      ),
    ).toMatchSnapshot();
  });
  it("should handle budo-city.dk-hold-og-tider HTML structure", async () => {
    // The team cards under the week's plan
    expect(
      renderClasses(
        cheerio.load(fixture("budo-city.dk-hold-og-tider.html"))(
          "article.hold",
        ),
        now,
      ),
    ).toMatchSnapshot();
  });
  it("should handle saikoodense.dk-kampteknik-og-sparringshold-fra-15-aar HTML structure", async () => {
    // The page leaves out its day, which the front page's card gives
    const $ = cheerio.load(
      fixture("saikoodense.dk-kampteknik-og-sparringshold-fra-15-aar.html"),
    );
    $("body").prepend($("<p>").text("Lørdag"));
    expect(
      renderClasses($("body"), now, {
        team: "Kampteknik og Sparringshold fra 15 år",
        monGrades: false,
        federation: "skif",
      }),
    ).toMatchSnapshot();
  });
});

describe("renderClasses", () => {
  it("should give classes named by their group the ages the page tells for it", () => {
    const html = `
      <p>Mandag 17:00 - 18:00 Børn/junior begynder</p>
      <p>Mandag 18:00 - 19:30 Voksen begynder</p>
      <p>Tirsdag 17:00 - 18:00 Tumlingehold</p>
      <p>Tumlingehold er fra 4 - 7 år. Børn- og juniorhold er fra 8 - 14 år. Voksenhold er fra 15 år og op.</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, ageRange }) => [className, ageRange],
      ),
    ).toEqual([
      ["Børn/junior begynder", { min: 8, max: 14 }],
      ["Voksen begynder", { min: 15, max: null }],
      ["Tumlingehold", { min: 4, max: 7 }],
    ]);
  });
  it("should give the times after a team's block the ages given after the block", () => {
    const html = `
      <div><p>Kids/Børn 1</p><p>og for nogen også i 0 klasse.</p></div>
      <p>Aldersgruppen på Kids/Børnehold er fra 5-7 år</p>
      <div><p>Træning:</p><p>Mandag 17.00-17.45</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, ageRange }) => [className, ageRange],
      ),
    ).toEqual([["Kids/Børn 1", { min: 5, max: 7 }]]);
  });
  it("should read a team's card past its description and belts to its times", () => {
    const html = `
      <article><div><h3>Nye Børn</h3><p>Fra 8 år</p></div>
        <div><p>For nybegyndere. Børnene lærer slag, spark og stillinger.</p><p>Bælte: Hvid og hvid med gul</p></div>
        <p>Mandag-fredag 16.15-16.45 Mandag og onsdag 16.45-17.30</p></article>
      <article><div><h3>Gradueringstræning</h3><p>Med Jesper sensei</p></div>
        <p>Forberedelse til næste bælte. Du skal være tilmeldt for at være med.</p>
        <p>Lørdag 09.00-12.00</p></article>
      <article><h3>Karate Fit</h3><p>Fysisk træning, der gør dig bedre på måtten.</p>
        <p>Lørdag 09.30-10.30, mobilitet Søndag 09.30-10.15, styrke</p></article>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, ageRange, instructors }) => [
          className,
          weekday,
          ageRange.min,
          instructors,
        ],
      ),
    ).toEqual([
      ["Nye Børn", "MO", 8, undefined],
      ["Nye Børn", "TU", 8, undefined],
      ["Nye Børn", "WE", 8, undefined],
      ["Nye Børn", "TH", 8, undefined],
      ["Nye Børn", "FR", 8, undefined],
      ["Nye Børn", "MO", 8, undefined],
      ["Nye Børn", "WE", 8, undefined],
      ["Gradueringstræning", "SA", null, ["Jesper sensei"]],
      ["Karate Fit, Mobilitet", "SA", null, undefined],
      ["Karate Fit, Styrke", "SU", null, undefined],
    ]);
  });
  it("should give a team its levels with their own times, and its own times after", () => {
    // The card's number goes, and the level before a name is the team's
    const html = `
      <div><div><p>01</p><p>Fra 8 år</p><h3>Børnehold</h3><p>Begyndere onsdag 18.00—19.00</p></div><p>Onsdag 18.00—20.00</p></div>
      <div><div><p>03</p><p>Øvede</p><h3>Ichiban</h3></div><p>Mandag 18.45—20.30</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, ageRange }) => [
          className,
          weekday,
          ageRange.min,
        ],
      ),
    ).toEqual([
      ["Børnehold, Begyndere", "WE", 8],
      ["Børnehold", "WE", 8],
      ["Ichiban, Øvede", "MO", null],
    ]);
  });
  it("should name a team by the level under its name", () => {
    const html = `
      <div><div><p>Børnehold</p><p>4 - 10år</p><p>Begynder</p></div><p>Lørdag: 10:30 - 11:30</p></div>
      <div><div><p>Børnehold</p><p>6 - 10 år</p><p>Øvede</p></div><p>Lørdag 9:30 - 10:30</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, ageRange }) => [className, ageRange],
      ),
    ).toEqual([
      ["Børnehold, Begynder", { min: 4, max: 10 }],
      ["Børnehold, Øvede", { min: 6, max: 10 }],
    ]);
  });
  it("should give the times after a team's own block the ages it gave", () => {
    const html = `
      <div><div><p>Børnehold</p><p>4 - 10år</p></div><p>Lørdag: 10:30 - 11:30</p></div>
      <div><div><p>Juniorhold</p><p>10 - 14 år</p></div><div><p>Tirsdag: 18:00 - 19:00</p><p>Torsdag: 18:00 - 19:00</p></div></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, ageRange }) => [className, weekday, ageRange],
      ),
    ).toEqual([
      ["Børnehold", "SA", { min: 4, max: 10 }],
      ["Juniorhold", "TU", { min: 10, max: 14 }],
      ["Juniorhold", "TH", { min: 10, max: 14 }],
    ]);
  });
  it("should read weekdays shortened before a time, but not before ages", () => {
    const html = `
      <h3>Børn/Juniorer</h3><ul><li>man+ons 17-18</li><li>lør 10-11</li></ul>
      <h3>Voksne</h3><p>Her træner man 15-17 år sammen</p><p>tir og tors 18-19</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Børn/Juniorer", "MO"],
      ["Børn/Juniorer", "WE"],
      ["Børn/Juniorer", "SA"],
      ["Voksne", "TU"],
      ["Voksne", "TH"],
    ]);
  });
  it("should read weekdays through to another, but a dash between two close days as those two", () => {
    const html = `
      <p>Børn: mandag til torsdag kl. 17-18</p>
      <p>Man- til onsdag: 19.00 - 20.00 Voksne</p>
      <p>Tirsdag - Torsdag 16.30 - 17.30 Juniorer</p>
      <p>Kata man-tors 20-21</p>
      <p>Mini Budo Mandag-fredag 16.15-16.45</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Børn", "MO"],
      ["Børn", "TU"],
      ["Børn", "WE"],
      ["Børn", "TH"],
      ["Voksne", "MO"],
      ["Voksne", "TU"],
      ["Voksne", "WE"],
      ["Juniorer", "TU"],
      ["Juniorer", "TH"],
      ["Kata", "MO"],
      ["Kata", "TU"],
      ["Kata", "WE"],
      ["Kata", "TH"],
      ["Mini Budo", "MO"],
      ["Mini Budo", "TU"],
      ["Mini Budo", "WE"],
      ["Mini Budo", "TH"],
      ["Mini Budo", "FR"],
    ]);
  });
  it("should read a weekend before its time as Saturday and Sunday, not as the day above", () => {
    const html = `
      <h3>Voksne</h3>
      <p>Fredag: 19.00 - 21.00</p>
      <p>Weekend: 10.00 - 14.00</p>
      <p>Weekenden kl. 9-10 Kata</p>
      <p>Weekender 11-12 Kumite</p>
      <p>Weekend – træningsplan udleveres efter optagelse</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, nextStart }) => [
          className,
          weekday,
          nextStart.toISOString().slice(11, 16),
        ],
      ),
    ).toEqual([
      ["Voksne", "FR", "18:00"],
      ["Voksne", "SA", "09:00"],
      ["Voksne", "SU", "09:00"],
      ["Kata", "SA", "08:00"],
      ["Kata", "SU", "08:00"],
      ["Kumite", "SA", "10:00"],
      ["Kumite", "SU", "10:00"],
    ]);
  });
  it("should keep a team's name over a plain Træningstider heading", () => {
    const html = `
      <h2>Børn (6–14 år)</h2><h3>Træningstider</h3>
      <p>Mandag kl. 17:00 – 18:00</p><p>Onsdag kl. 17:00 – 18:00</p>
      <div><h2>Voksne</h2><div><h3>Træningstider</h3>
      <p>Tirsdag kl. 19:00 – 20:30</p></div></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Børn (6–14 år)", "MO"],
      ["Børn (6–14 år)", "WE"],
      ["Voksne", "TU"],
    ]);
  });
  it("should split schedules joined by a plus, each under its team", () => {
    const html = `
      <p><strong>Børn 7 – 9 år</strong></p>
      <div><p>For alle børn i aldersgruppen 7 – 9 år.<br>
      <strong>Tid og sted<br></strong>Mandag kl. 17.30 – 18.30 + Onsdag kl.
      17.30 – 18.30 + Sortbæltetræning Torsdag kl. 17.30 – 18.30 i klubbens
      dojo</p></div>
      <p><a href="/events">Se alle kommende aktiviteter</a></p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Børn 7 – 9 år", "MO"],
      ["Børn 7 – 9 år", "WE"],
      ["Sortbæltetræning", "TH"],
    ]);
  });
  it("should keep a team's name over its times' label in the same block", () => {
    const card = (name: string, who: string, times: string) => `
      <div><div><p><strong>${name}</strong></p></div>
      <div><div><p>Træningen er inkluderet i kontingentet, hvis man går til
      karate hos <br>Sydkystens Karate Klub<br><br>${who}<br><br>
      <strong>Tid og sted<br></strong>${times}</p></div>
      <div><p><strong>Pris</strong><br>400 kr. pr. halvår</p></div></div></div>`;
    const html =
      card(
        "Konditionstræning",
        "For alle medlemmer.",
        "Lørdag kl. 08.30 – 09.30 i klubbens dojo",
      ) +
      card(
        "Powertraining",
        "For alle der fyldt 18 år",
        "Tirsdage kl. 17.00 – 18.00, torsdage kl. 18.30 – 19.30",
      );
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Konditionstræning", "SA"],
      ["Powertraining", "TU"],
      ["Powertraining", "TH"],
    ]);
  });
  it("should give a class its focus from its name", () => {
    const html = `
      <p>Mandag 17.00-18.00 Kata</p><p>Tirsdag 17.00-18.00 Kumite</p>
      <p>Fredag 18.00-19.30 Friday Fight</p><p>Lørdag 10.00-12.00 FIGHTCLUB</p>
      <p>Søndag 10.00-12.00 Konkurrencehold</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, type }) => [className, type],
      ),
    ).toEqual([
      ["Kata", "kata"],
      ["Kumite", "kamp"],
      // Enso People Karate's, which aren't fighting classes
      ["Friday Fight", null],
      ["FIGHTCLUB", null],
      ["Konkurrencehold", "stævne"],
    ]);
  });
  it("should read a table's instructors under its header in <thead>", () => {
    const html = `
      <table>
        <thead><tr><th>Dag</th><th>Tid</th><th>Hold</th><th>Instruktører</th></tr></thead>
        <tbody>
          <tr><th>Tirsdag</th><td>kl. 17.00–18.00</td><td>Børnehold (fra 6 år)</td><td>Kim og Josefine</td></tr>
          <tr><th>Tirsdag</th><td>kl. 18.00–19.30</td><td>Basis-hold</td><td>Bardur, Jonas og Jesper</td></tr>
        </tbody>
      </table>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, instructors }) => [
          className,
          weekday,
          instructors,
        ],
      ),
    ).toEqual([
      ["Børnehold (fra 6 år)", "TU", ["Kim", "Josefine"]],
      ["Basis-hold", "TU", ["Bardur", "Jonas", "Jesper"]],
    ]);
  });
  it("should split instructors on an ampersand and give each the plural title before them", () => {
    const html = `
      <p>Tirsdag 17:00-18:00 Børnehold</p>
      <p>Instruktør: Sensei Morten, Sempais Mette &amp; JC</p>
      <p>Torsdag 17:00-18:00 Minihold</p>
      <p>Instruktør: Kim &amp; Mariam</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([
      ["Børnehold", ["Sensei Morten", "Sempai Mette", "Sempai JC"]],
      ["Minihold", ["Kim", "Mariam"]],
    ]);
  });
  it("should leave a sentence about an instructor out of the instructors", () => {
    const html = `
      <p>Sensei Bardur er klubbens chefinstruktør.</p>
      <p>Tirsdag 17:00-18:00 Børnehold</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([["Børnehold", undefined]]);
  });
  it("should read the instructors in a row under their heading, past its price and season", () => {
    const html = `
      <h4>ASPIRANTER (Børn 6-9år)</h4>
      <div>
        <div><p>Træningstider</p><p>Kontingent</p><p>Sæson</p><p>Instruktører</p></div>
        <div>
          <p>Tirsdage kl.17.00-17.40</p><p>kr. 450,-</p><p>Uge 34 til 1 juni</p>
          <div>
            <div><p>Anders And</p><p>Chefinstruktør (3.dan)</p></div>
            <div><p>Mickey Mouse</p><p>Hjælpeinstruktør (5.kyu)</p></div>
          </div>
        </div>
      </div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([["ASPIRANTER (Børn 6-9år)", ["Anders And", "Mickey Mouse"]]]);
  });
  it("should read instructors listed under their label, each on their days", () => {
    const html = `
      <h3>Børn & unge</h3>
      <p>Træningstider:</p>
      <p>Tirsdag og torsdag – 17:00 – 18:00</p>
      <p>Instruktører:</p>
      <ul><li>Sempai Anders (tirs)</li><li>Sempai Mickey (tors)</li><li>Sempai Fedtmule</li></ul>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ weekday, instructors }) => [weekday, instructors],
      ),
    ).toEqual([
      ["TU", ["Sempai Anders", "Sempai Fedtmule"]],
      ["TH", ["Sempai Mickey", "Sempai Fedtmule"]],
    ]);
  });
  it("should give the instructors listed under their heading the teams they name", () => {
    const html = `
      <p>Hold.:</p>
      <p>- Børnehold 6-11 år. Tirsdag og Torsdag 18:00 - 19:00</p>
      <p>- Voksenhold 12+ år. Tirsdag og Torsdag 19:00 - 20:30</p>
      <p>Trænere</p>
      <p>- Sensei Anders And - Voksenhold</p>
      <p>- Sempai Mickey Mouse - Børnehold</p>
      <p>- Sempai Fedtmule</p>
      <p>Kontingent.:</p>
      <p>- 700kr</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now)
        .filter(({ weekday }) => weekday === "TU")
        .map(({ className, instructors }) => [className, instructors]),
    ).toEqual([
      ["Børnehold 6-11 år", ["Sempai Mickey Mouse", "Sempai Fedtmule"]],
      ["Voksenhold 12+ år", ["Sensei Anders And", "Sempai Fedtmule"]],
    ]);
  });
  it("should give classes the place they train", () => {
    const html = `
      <p>Ringkøbing</p>
      <p>Dojo.:</p><p>- Vesterhavshallen, Ringkøbing</p>
      <p>Hold.:</p><p>- Børnehold 6-11 år. Tirsdag 18:00 - 19:00</p>
      <p>Videbæk</p>
      <p>Dojo.:</p><p>- Kraftværket, Videbæk</p>
      <p>Hold.:</p><p>- Fælleshold. Mandag 17.00 - 18.30</p>
      <p>Dojo: 2 Instruktører: Anders And</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, location }) => [className, location],
      ),
    ).toEqual([
      ["Børnehold 6-11 år", "Vesterhavshallen, Ringkøbing"],
      ["Fælleshold", "Kraftværket, Videbæk"],
    ]);
  });
  it("should read instructors listed with their grades and roles", () => {
    const html = `
      <h3>Instruktører:</h3>
      <ul>
        <li><p>Anders Sensei, 7. dan jka</p><p>Klubbens chefinstruktør</p></li>
        <li><p>Mickey Senpai, 1. dan jka</p><p>Instruktør</p></li>
      </ul>
      <h3>Træningstider:</h3>
      <p>Voksne:</p><p>Mandag kl. 18:00 til 19:00</p>`;
    const after = `
      <div>
        <h3>Træningstider</h3>
        <p>Nye: Tirsdag 17-18.</p><p>Øvede: Torsdag 17-18.</p>
      </div>
      <div>
        <h3>Instruktører</h3>
        <div><p>Fedtmule Hansen, 7.Dan Karate</p><p>Rip Andersen. Karate</p></div>
        <p>Rap Andersen, 1.Dan Jiu-Jitsu</p>
      </div>`;
    expect(
      [html, after].flatMap((page) =>
        renderClasses(cheerio.load(page)("body"), now).map(
          ({ className, instructors }) => [className, instructors],
        ),
      ),
    ).toEqual([
      ["Voksne", ["Anders Sensei", "Mickey Senpai"]],
      ["Nye", ["Fedtmule Hansen", "Rip Andersen", "Rap Andersen"]],
      ["Øvede", ["Fedtmule Hansen", "Rip Andersen", "Rap Andersen"]],
    ]);
  });
  it("should read instructors on the line under their label", () => {
    const html = `
      <p>Mandag kl. 16 - 17 i den gamle gymnastiksal.</p>
      <p>Involverede trænere:<br>Anders And og Mickey Mouse<br>Holdleder:<br>Fedtmule</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now, { className: "Børn" }).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([["Børn", ["Anders And", "Mickey Mouse"]]]);
  });
  it("should give the instructors ending a block all of its classes", () => {
    const html = `
      <p>Træning åben for børn og voksne:</p>
      <ul>
        <li>Mandag kl. 17.30 til kl. 18.30: nye og let øvede</li>
        <li>Mandag kl. 18.30 til 20.00: øvede</li>
        <li>Anders And og Mickey Mouse er trænere</li>
      </ul>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([
      ["Nye og let øvede", ["Anders And", "Mickey Mouse"]],
      ["Øvede", ["Anders And", "Mickey Mouse"]],
    ]);
  });
  it("should not take the word for instructors as one", () => {
    const html = `
      <p>Børn</p><p>Mandag 17:00-18:00</p>
      <p>Instruktører: Børneholdinstruktører</p>
      <p>Konkurrence</p><p>Tirsdag 18:00-19:00</p>
      <p>Instruktører: Instruktørteam / Anders And</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([
      ["Børn", undefined],
      ["Konkurrence", ["Anders And"]],
    ]);
  });
  it("should not name a class after a contact", () => {
    const html = `
      <div><p>Adresse</p><p>Idrætshuset</p></div>
      <div><p>Formand Anders And</p><p>1234 5678</p></div>
      <div><p>Træningstid.</p><p>Søndag kl. 14.30 - 16.30</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now, {
        unnamed: "Senpaiholdet",
      }).map(({ className, weekday }) => [className, weekday]),
    ).toEqual([["Senpaiholdet", "SU"]]);
  });
  it("should keep a class shown again with a note in brackets once, with the note", () => {
    const html = `
      <table>
        <thead><tr><th>Dag</th><th>Tid</th><th>Hold</th><th>Instruktører</th></tr></thead>
        <tbody>
          <tr><td>Tirsdag</td><td>17:00-18:00</td><td>Børnehold (fra 6 år)</td><td>Kim og Josefine</td></tr>
          <tr><td>Torsdag</td><td>17:00-18:00</td><td>Børnehold (fra 6 år)</td><td>Kim og Fabian</td></tr>
        </tbody>
      </table>
      <h3>Børnehold</h3>
      <p>Tirsdag og torsdag 17:00-18:00</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, instructors }) => [
          className,
          weekday,
          instructors,
        ],
      ),
    ).toEqual([
      ["Børnehold (fra 6 år)", "TU", ["Kim", "Josefine"]],
      ["Børnehold (fra 6 år)", "TH", ["Kim", "Fabian"]],
    ]);
  });
  it("should take a range ending in minutes before a grade as a time", () => {
    const html = `
      <p>Tirsdag:</p><p>17.30-18.30 Pandaer 8-10 år</p>
      <p>18.30-20.00 Dan-grader</p><p>Torsdag:</p><p>18.30-20.00 Kyu-grader</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Pandaer 8-10 år", "TU"],
      ["Dan-grader", "TU"],
      ["Kyu-grader", "TH"],
    ]);
  });
  it("should keep a team's name over its times' label, without prefixing names below it", () => {
    const html = `
      <h3>Miniput</h3><div><h4>Tider og instruktører</h4>
      <div><p>Træningstider:</p><div><p>Lørdag – 10:00 – 11:00</p></div></div></div>
      <p>Etabl. 1975</p><div><p>Træningstider:</p>
      <div><p>Hold 2. Børn/unge 9 år og op</p><p>Mandag 17.00-18.00</p></div></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map((c) => c.className),
    ).toEqual(["Miniput", "Hold 2. Børn/unge 9 år og op"]);
  });
  it("should take a team's page and the footer's times as one class", () => {
    const html = `
      <h2>Børneholdet</h2><div><p>Træningstider:</p>
      <div><p>Tirsdag: 17.30 – 18.30</p></div></div>
      <footer><p>Træningstider:</p>
      <div><p>BØRN: Tirsdag: 17:30-18:30</p><p>VOKSNE: Tirsdag: 18:30-20:00</p></div></footer>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map((c) => c.className),
    ).toEqual(["Børneholdet", "VOKSNE"]);
  });
  it("should keep a heading's name over the label after its times", () => {
    const html = `
      <h3>Shōrin-Ryū Kids 8+</h3>
      <div><p>Mandag og Torsdag.</p><p>Kl. 15:45-16:45</p><p>Børnehold</p></div>
      <h3>Kōryu Jissen Shōrin-Ryū 13+</h3>
      <div><p>Mandag og Torsdag.</p><p>Kl. 17:00-18:30</p>
      <p>Selvforsvarstræning.</p><p>Unge/Teenager</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, ageRange }) => [
          className,
          weekday,
          ageRange.min,
        ],
      ),
    ).toEqual([
      ["Shōrin-Ryū Kids 8+", "MO", 8],
      ["Shōrin-Ryū Kids 8+", "TH", 8],
      ["Kōryu Jissen Shōrin-Ryū 13+", "MO", 13],
      ["Kōryu Jissen Shōrin-Ryū 13+", "TH", 13],
    ]);
  });
  it("should not name a class by its availability or the venue's opening hours", () => {
    const html = `
      <h4>Tirsdag</h4>
      <div><div><div>Prøvetime mulig</div><div>Pandaerne | 1</div><p>Kl. 17:00 - 18:00</p><p>6 - 13 år</p></div><a>Tilmeld</a></div>
      <div><div><div>Få pladser</div><div>Øvede Voksne | 4</div><p>Kl. 19:00 - 20:00</p></div><a>Tilmeld</a></div>
      <p>For personlige og telefoniske henvendelser: Mandag – torsdag: kl. 17.00 – 20.00</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Pandaerne", "TU"],
      ["Øvede Voksne", "TU"],
    ]);
  });
  it("should give a booking page's team the ages after its time, not its code as a time", () => {
    const row = (team: string, time: string, ages: string) =>
      `<div><div><div>${team}</div><div>${time}</div><div>Flere tider</div><div>Dojo</div><div>${ages}</div></div><a>Tilmeld</a></div>`;
    const html = `<h4>Tirsdag</h4>
      ${row("Prøvetræning | 4-5", "Kl. 16:30 - 17:15", "3 - 6 år")}
      ${row("Elite | E1", "Kl. 18:00 - 19:30", "13 - 99 år")}`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, ageRange }) => [className, ageRange.min, ageRange.max],
      ),
    ).toEqual([
      ["Prøvetræning", 3, 6],
      ["Elite", 13, null],
    ]);
  });
  it("should not read remarks, how often or a dated day as classes", () => {
    const html = `
      <p>Familiehold</p><p>Søndag fra 11.45 - 12.30</p>
      <p>BEMÆRK: 3 &amp; 4 årige kan kun deltage på familieholdet søndag 11.45-12.30.</p>
      <p>Minibudo (1-2 gang om ugen)</p>
      <p>Åbent hus i klubben onsdag d. 13. August 2025. Kom og træn med fra kl. 17-19</p>
      <p>Du skal møde i Dojoen lørdag kl. 11.30-12.30, hvor du selv varmer op</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([["Familiehold", "SU"]]);
  });
  it("should not split a name with a plus in it", () => {
    const html = `<p>Mandag 17.00-18.00 Børn (7-14 år) + Ungdom (15-17 år)</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map((c) => c.className),
    ).toEqual(["Børn (7-14 år) + Ungdom (15-17 år)"]);
  });
  it("should qualify a team named further up with the level after its times", () => {
    const html = `
      <h3>Voksne (fra 15 år)</h3>
      <div><p>Træningstider:</p><ul>
        <li>Mandag kl. 18.10 - 19.10 (hvid til violet)</li>
        <li>Mandag kl. 18.10 - 19.40 (brun og sort)</li>
      </ul></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map((c) => c.className),
    ).toEqual([
      "Voksne (fra 15 år), Hvid til violet",
      "Voksne (fra 15 år), Brun og sort",
    ]);
  });
  it("should not read dates as times, nor a dated day as a weekly class", () => {
    const html = `
      <p>TRÆNINGSTIDER FRA DEN 12/8-26 TIL DEN 16/12-26:</p>
      <p>Onsdag 18.00 – 19.00 Begyndere</p>
      <p>Graduering</p>
      <p>UGE 50 Onsdag 9/12 18.00-20.00</p>
      <p>JULEFERIE FRA 17/12-26 – 6/1-27</p>
      <div><p>TRÆNINGSTIDERNE FRA DEN 6/1-2027 TIL DEN 24/6-2027:</p>
      <p>Torsdag 18.00 – 19.00 10 – 8 KYU (HVID – GUL – ORANGE)</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Begyndere", "WE"],
      ["10 – 8 KYU (HVID – GUL – ORANGE)", "TH"],
    ]);
  });
  it("should keep a class shown twice once, with its instructors' fullest names", () => {
    const html = `
      <div><p>Tirsdag 17.00 - 18.00 Kata 1</p>
        <p>Instruktør: Sensei Henrik Larsen</p></div>
      <div><p>Tirsdag 17.00 - 18.00 Kata 1</p>
        <p>Instruktør: Sensei Henrik Sensei Liselotte</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, instructors }) => [className, instructors],
      ),
    ).toEqual([["Kata 1", ["Sensei Henrik Larsen", "Sensei Liselotte"]]]);
  });
  it("should keep a class shown twice once, with its name worded differently", () => {
    const html = `
      <div><p>Mandag 16.00 - 17.00 Junior 2.kyu - sortbælter</p>
        <p>Lørdag 10.00 - 11.00 Kumite, Børn og voksne</p></div>
      <div><p>Mandag 16.00 - 17.00 Junior 2.kyu - Dan</p>
        <p>Mandag 16.00 - 17.00 Junior 4.kyu - Dan</p>
        <p>Lørdag 10.00 - 11.00 Kumite for alle: Børn og voksne</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className }) => className,
      ),
    ).toEqual([
      "Junior 2.kyu - sortbælter",
      "Kumite, Børn og voksne",
      "Junior 4.kyu - Dan",
    ]);
  });
  it("should give times that name nothing the name of the line before with its own time, but not past another day", () => {
    const html = `
      <p>Kata: onsdag 18.00-19.00</p>
      <p>Fredag 18.00-20.00</p>
      <p>Søndag træner vi i Præstøhallen</p>
      <p>Kl 12:30-14:00</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Kata", "WE"],
      ["Kata", "FR"],
    ]);
  });
  it("should read whole hours with til after kl. or before minutes, but not ages", () => {
    const html = `
      <p>Børn mandag kl. 17 til 18</p>
      <p>Unge tirsdag fra kl. 17 til kl. 18</p>
      <p>Voksne onsdag 18 til 19.30</p>
      <p>Mini torsdag kl. 16.30-17.15 for 6 til 9 år</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, nextStart, nextEnd }) => [
          className,
          weekday,
          nextStart.toISOString().slice(11, 16),
          nextEnd.toISOString().slice(11, 16),
        ],
      ),
    ).toEqual([
      ["Børn", "MO", "16:00", "17:00"],
      ["Unge", "TU", "16:00", "17:00"],
      ["Voksne", "WE", "17:00", "18:30"],
      ["Mini for 6 til 9 år", "TH", "15:30", "16:15"],
    ]);
  });
  it("should not qualify a name with a skip link above it", () => {
    const html = `
      <p>Skip to main content</p>
      <div><p>Fri træning</p><p>Fredag 17.00-19.30</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className }) => className,
      ),
    ).toEqual(["Fri træning"]);
  });
  it("should not take a sentence running on to the next line for a name", () => {
    const html = `
      <h2>Kom forbi og træn med</h2><p>Vi er delt op på to hold.</p>
      <div><div>Fredag</div><div>17:00 - 19:30 (Fri træning)</div></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className }) => className,
      ),
    ).toEqual(["Fri træning"]);
  });
  it("should not take an instructor's role between a team's times for a name", () => {
    const html = `
      <h3>Børn</h3><p>Mandag 17.00-18.00</p><p>Chefinstruktør</p>
      <p>Onsdag 17.00-18.00</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Børn", "MO"],
      ["Børn", "WE"],
    ]);
  });
  it("should leave out times that aren't a class's: cancelled, closed, a sentence or a break", () => {
    const html = `
      <h3>Børn</h3>
      <p>Mandag kl. 17:00-18:00 aflyst</p>
      <p>Tirsdag kl. 17:00 til 18:00 – midlertidigt lukket</p>
      <p>Det er muligt at træne onsdag kl. 17-18</p>
      <p>Der er fællestræning om lørdagen kl. 9.30-10.00</p>
      <p>kl.: 12.00 - 13.00 Pause</p>
      <p>Torsdag 17-18</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([["Børn", "TH"]]);
  });
  it("should read several teams' times on one line, each name before or after its time", () => {
    const html = `
      <p>Mandag og torsdag</p>
      <p>Børn fra 17.15 -18.15 og farvede bælter unge og begynder voksne kl. 18.15 -19.15, sortbælte træning 19.15 – 20.15</p>
      <p>Tirsdag og onsdag: 17-18 Junior, 18-19.30 Voksne</p>
      <p>Lørdag: Kata 10-11 og Kumite 11-12</p>
      <p>Søndag fra 10 til 11.30 Kobudo og fra 11.30 til 13.00 Fri træning</p>
      <h3>Seniorer</h3><p>Fredag 17-18 og 18.30-19.30</p>
      <p>Træning fredag 20-21 (opvarmning fra 19.45-20.00)</p>
      <h3>Lørdagstræning</h3>
      <p>Lør kl. 10-11 (børn/juniorer) og 11-13 (konkurrenceholdet)</p>
      <h3>Sommertræning</h3><p>man. 17.30-18.30 samt ons. 18.30-19.30</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, nextStart }) => [
          className,
          weekday,
          nextStart.toISOString().slice(11, 16),
        ],
      ),
    ).toEqual([
      ["Børn", "MO", "16:15"],
      ["Børn", "TH", "16:15"],
      ["Farvede bælter unge og begynder voksne", "MO", "17:15"],
      ["Farvede bælter unge og begynder voksne", "TH", "17:15"],
      ["Sortbælte træning", "MO", "18:15"],
      ["Sortbælte træning", "TH", "18:15"],
      ["Junior", "TU", "16:00"],
      ["Junior", "WE", "16:00"],
      ["Voksne", "TU", "17:00"],
      ["Voksne", "WE", "17:00"],
      ["Kata", "SA", "09:00"],
      ["Kumite", "SA", "10:00"],
      ["Kobudo", "SU", "09:00"],
      ["Fri træning", "SU", "10:30"],
      ["Seniorer", "FR", "16:00"],
      ["Seniorer", "FR", "17:30"],
      ["Træning (opvarmning fra 19.45-20.00)", "FR", "19:00"],
      ["Lørdagstræning, Børn/juniorer", "SA", "09:00"],
      ["Lørdagstræning, Konkurrenceholdet", "SA", "10:00"],
      ["Sommertræning", "MO", "16:30"],
      ["Sommertræning", "WE", "17:30"],
    ]);
  });
  it("should leave a lowercase i before the weekdays out of a name", () => {
    const html = `
      <p>Karate i mandag 17-18</p>
      <p>Karate Kids I tirsdag 17-18</p>
      <p>Kamptræning (lørdag 10:00 - 11:30)</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Karate", "MO"],
      ["Karate Kids I", "TU"],
      ["Kamptræning", "SA"],
    ]);
  });
  it("should give a team the ages on a line before its name", () => {
    const html = `
      <div><div><p>Fra 8 år</p><h3>Børnehold</h3></div><p>Onsdag 18.00-20.00</p></div>
      <div><div><p>13-17 år</p><h3>Ungdom</h3></div><p>Fredag 18.00-20.00</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, ageRange }) => [className, ageRange],
      ),
    ).toEqual([
      ["Børnehold", { min: 8, max: null }],
      ["Ungdom", { min: 13, max: 17 }],
    ]);
  });
  it("should keep a note in brackets after a label's colon, without the colon", () => {
    // …but a note in words after it is left out
    const html = `
      <p>Kata - voksen (Øvede) (fra 18 år): lørdag kl. 09:30–11:00 (lige uger).</p>
      <p>Børn 5-7 år: Søndag kl 10-11 forældre er velkommen til at træne med (Familietræning voksen+barn)</p>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday }) => [className, weekday],
      ),
    ).toEqual([
      ["Kata - voksen (Øvede) (fra 18 år) (lige uger)", "SA"],
      ["Børn 5-7 år", "SU"],
    ]);
  });
  it("should not take ages from a sentence to the reader", () => {
    // Ringsted Shotokan's home page, above its times
    const html = `
      <h2>VELKOMMEN</h2>
      <p>Vi har stadig plads til nye unge over 15 år og voksne, der har lyst til at gå til karate.</p>
      <div><p>Vi træner mandag og torsdag</p>
      <p>Børn fra 17.15 -18.15 og farvede bælter unge og begynder voksne kl. 18.15 -19.15</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, weekday, ageRange }) => [className, weekday, ageRange],
      ),
    ).toEqual([
      ["Børn", "MO", { min: null, max: null }],
      ["Børn", "TH", { min: null, max: null }],
      [
        "Farvede bælter unge og begynder voksne",
        "MO",
        { min: null, max: null },
      ],
      [
        "Farvede bælter unge og begynder voksne",
        "TH",
        { min: null, max: null },
      ],
    ]);
  });
  it("should start a class in even or odd weeks in the next week of those, named or given by its weekday", () => {
    // Tuesday 1 December 2026 is in week 49
    const html = `
      <p>Mandag 17.00-18.00 Kobudo (lige uger)</p>
      <p>Mandag 18.00-19.00 Kata (ulige uger)</p>
      <p>Onsdag 17.00-18.00 Kamptræning (ulige uger)</p>
      <p>Torsdag 17.00-18.00 Dangradueringstræning hver 2. torsdag i lige uger</p>
      <p>Fredag 17.00-18.00 Voksne</p>
      <div><p>Lørdage i lige uger</p><p>Fri træning fra 10:00 - 11:00</p></div>
      <div><p>Søndag 10.00-11.00 Kobudo (lige uger)</p><p>11.00-12.00 Karate</p></div>`;
    expect(
      renderClasses(cheerio.load(html)("body"), now).map(
        ({ className, nextStart }) => [
          className,
          nextStart.toISOString().slice(0, 10),
        ],
      ),
    ).toEqual([
      ["Kobudo (lige uger)", "2026-12-07"],
      ["Kata (ulige uger)", "2026-12-14"],
      ["Kamptræning (ulige uger)", "2026-12-02"],
      ["Dangradueringstræning hver 2. torsdag i lige uger", "2026-12-10"],
      ["Voksne", "2026-12-04"],
      ["Fri træning (lige uger)", "2026-12-12"],
      ["Kobudo (lige uger)", "2026-12-13"],
      ["Karate", "2026-12-06"],
    ]);
    // Week 53 of 2026 and week 1 of 2027 are both odd
    expect(
      renderClasses(
        cheerio.load("<p>Mandag 17.00-18.00 Kobudo (lige uger)</p>")("body"),
        new Date("2026-12-29T12:00:00Z"),
      ).map(({ nextStart }) => nextStart.toISOString().slice(0, 10)),
    ).toEqual(["2027-01-11"]);
  });
});

describe("parseKlubmodulTeamPlan", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  // A Monday of team cards, as Klubmodul's team plan has them
  const plan = (
    ...cards: [team: string, ages: [number, number], description: string][]
  ) =>
    `<div class="weekday" id="monday">${cards
      .map(
        ([team, [ageFrom, ageTo], description]) =>
          `<div class="team-item-wrapper" agefrom="${ageFrom}" ageto="${ageTo}">
            <div class="team-header"><span class="bold"><span>${team}</span></span></div>
            <div class="team-time"><span>Kl.</span> <span>17:30</span> <span> - </span> <span>18:30</span></div>
            <div class="team-text"><span>${description}</span></div>
          </div>`,
      )
      .join("")}</div>`;
  const names = (page: string) =>
    parseKlubmodulTeamPlan(page, now).map((c) => c.className);

  it("should name teams that share a name by their descriptions' ages", () => {
    expect(
      names(
        plan(
          ["Børn & unge", [5, 10], "Børnehold 6-8 år"],
          ["Børn & unge", [8, 16], "Børn og unge 9-11 år"],
          ["Børn & unge", [11, 16], "Børn og unge 12-15 år"],
        ),
      ),
    ).toEqual([
      "Børnehold 6-8 år",
      "Børn og unge 9-11 år",
      "Børn og unge 12-15 år",
    ]);
  });
  it("should leave out honorary members set up as a team", () => {
    expect(
      names(
        plan(
          ["Voksne", [18, 99], "Æresmedlemmer"],
          ["Voksne", [18, 99], "Voksne, sortbælter (1. dan - 2. dan)"],
        ),
      ),
    ).toEqual(["Voksne, sortbælter (1. dan - 2. dan)"]);
  });
  it("should take two teams of one name, time and ages as one class, by the one that gives its grades", () => {
    const classes = parseKlubmodulTeamPlan(
      plan(
        ["Nye voksne", [18, 99], ""],
        [
          "Nye voksne",
          [18, 99],
          "Holdet er for ikke graduerede til og med graduerede 4. kyu.",
        ],
      ),
      now,
    );
    expect(classes).toHaveLength(1);
    expect(classes[0].rankRange).toEqual({ min: -10.5, max: -4 });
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
    "Begyndere (børn) 14-11 kyu": {
      rankRange: { min: -24, max: -21 },
      ageRange: { min: null, max: null },
    },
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
    // A Klubmodul card's ages: 0 and 99 are no limit
    "0 - 10 år": {
      rankRange: { min: null, max: null },
      ageRange: { min: null, max: 10 },
    },
    "18 - 99 år": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 18, max: null },
    },
    "12 - 96 år": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 12, max: null },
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
    // One grade with nothing bounding it is the team's grade
    "Tigerne, 7 - 9 år, 10 kyu": {
      rankRange: { min: -10, max: -10 },
      ageRange: { min: 7, max: 9 },
    },
    "Delfiner, 6 - 9 år, 7. kyu": {
      rankRange: { min: -7, max: -7 },
      ageRange: { min: 6, max: 9 },
    },
    "9. kyu, 5 - 7 år": {
      rankRange: { min: -9, max: -9 },
      ageRange: { min: 5, max: 7 },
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
    "Senior Hold / 15-99+ år.": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 15, max: null },
    },
    "Voksenhold (15-xx år)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 15, max: null },
    },
    "Voksne (>15 år)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 15, max: null },
    },
    "KONKURRENCE Holdet (7+ år)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 7, max: null },
    },
    // One age, for children of that age
    "Kobra (5 årige)": {
      rankRange: { min: null, max: null },
      ageRange: { min: 5, max: 5 },
    },
    "Mini (5 år)": {
      rankRange: { min: null, max: null },
      ageRange: { min: 5, max: 5 },
    },
    // …but not a bound, which is one end, nor an adult's, which is where they
    // start
    "Junior (under 16 år)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: null, max: 15 },
    },
    "Begyndere under 10 år (B1)": {
      rankRange: { min: null, max: null },
      ageRange: { min: null, max: 9 },
    },
    "Børn 6.– 4. kyu unge op til ca. 14 år": {
      rankRange: { min: -6, max: -4 },
      ageRange: { min: null, max: 14 },
    },
    "Voksne (18 år)": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: null, max: null },
    },
    // Beginners and one grade: beginners up to it
    "Tradionel karate Begyndere (10. kyu/hvidt bælte)": {
      rankRange: { min: -10.5, max: -10 },
      ageRange: { min: null, max: null },
    },
    "Voksne, begyndere + 10. kyu": {
      rankRange: { min: -10.5, max: -10 },
      ageRange: { min: null, max: null },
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
    "Shōrin-Ryū Kids 8+": {
      rankRange: { min: null, max: -21 },
      ageRange: { min: 8, max: null },
    },
    "SIHRU holdet er for 40+....": {
      rankRange: { min: -10.5, max: null },
      ageRange: { min: 40, max: null },
    },
    "9. kyu (fra 15 år) samt 8. og 7. kyu (alle aldre)": {
      rankRange: { min: -9, max: -7 },
      ageRange: { min: null, max: null },
    },
    // The youngest welcome after "alle aldre"
    "Voksne Kyu grader alle aldre + 18 (juniorer fra 13 år er velkommen)": {
      rankRange: { min: -10, max: null },
      ageRange: { min: 13, max: null },
    },
    "Voksne Kyu grader (alle aldre og Juniorer der er fyldt 13 år er velkommen)":
      {
        rankRange: { min: -10, max: null },
        ageRange: { min: 13, max: null },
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
    "Shotokids / Minikarate 4-7 år (hold for børn under 8 år)": {
      rankRange: { min: null, max: -21 },
      ageRange: { min: 4, max: 7 },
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
  it.each(Object.entries(cases))("%s", (input, expected) => {
    expect(getAgeAndRankFromClassName(input)).toEqual(expected);
  });
});

describe("ageFromAgeGroups", () => {
  const ages = {
    mini: { min: 4, max: 6 },
    børn: { min: 7, max: 14 },
    voksne: { min: 15, max: null },
  };
  it.each([
    ["Børnetræning - Øvede", { min: 7, max: 14 }],
    ["Barn fortsætter", { min: 7, max: 14 }],
    ["Voksentræning", { min: 15, max: null }],
    ["Junior/Senior", { min: null, max: null }],
    ["Senior øvede", { min: 15, max: null }],
    ["Børn og voksne", { min: 7, max: null }],
    ["Minikarate", { min: 4, max: 6 }],
    ["Minibørn", { min: 4, max: 6 }],
    ["Mini og børn", { min: 4, max: 14 }],
    ["Fri træning", { min: null, max: null }],
    // Groups without ages
    ["Juniorhold", { min: null, max: null }],
    ["Kids Hold 1", { min: null, max: null }],
    ["Voksen/unge 1", { min: null, max: null }],
    // Families
    ["Hvid familie/voksen - begynder", { min: null, max: null }],
    ["Børn begynder/forældre-børn træning", { min: null, max: null }],
    // Who it's shared with
    ["Kata træning fælles med voksenholdet", { min: null, max: null }],
    ["Børn fælles med voksenholdet", { min: 7, max: 14 }],
  ])("%s", (className, expected) => {
    expect(ageFromAgeGroups(className, { min: null, max: null }, ages)).toEqual(
      expected,
    );
  });
  it.each([
    // Ages the class gives
    ["Børn 6-8 år", { min: 6, max: 8 }, { min: 6, max: 8 }],
    // …completed by its group
    ["Børn 11+ år", { min: 11, max: null }, { min: 11, max: 14 }],
    ["Børnehold (fra 7 år)", { min: 7, max: null }, { min: 7, max: 14 }],
    ["Børn under 10 år", { min: null, max: 9 }, { min: 7, max: 9 }],
    // …where the group fits them
    ["Børn 15+ år", { min: 15, max: null }, { min: 15, max: null }],
    ["Voksne 14-", { min: 14, max: null }, { min: 14, max: null }],
  ])("%s with %o", (className, ageRange, expected) => {
    expect(ageFromAgeGroups(className, ageRange, ages)).toEqual(expected);
  });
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

// The time of day in Danish time, as clubs give it: "10:30"
const danishTime = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Copenhagen",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
describe("isBreak", () => {
  it.each([
    ["Juleferie", true],
    ["Juleferie Lukket", true],
    ["Efterårsferie - ingen træning", true],
    ["Træningsfri", true],
    ["Klubben er lukket", true],
    ["Juleferien", true],
    ["Påskeferie - INGEN KARATE TRÆNING", true],
    ["Juleferie kun træning ved opslag i kalender", true],
    ["Sommerpause", true],
    ["Den ordinære holdtræning holder julepause", true],
    // A day's training cancelled, not one team's
    ["Træningen er aflyst", true],
    ["SE HER TRÆNINGEN ER AFLYST", true],
    ["Træning AFLYST pga. Opvisninger", true],
    ["Børnetræning aflyst", false],
    ["Kamptræning aflyst", false],
    ["Træning for børn aflyst", false],
    // Training in the holidays, the day a break starts, and a break for some
    // teams only
    ["Sommerferie-træning", false],
    ["Sommerferie starter", false],
    ["Vinterferie på børne- og juniorhold", false],
    ["INGEN TRÆNING NYBEGYNDERE", false],
    ["juleferietræning 16.00-17.30", false],
    // The holiday's activities
    ["– Aktiv ferie i uge 7. HKS har et arrangement om fredagen.", false],
    // Not breaks at all
    ["Lukket træning for landsholdet", false],
    ["Feriehold for børn", false],
    ["Øresunds Kyu Cup", false],
  ])("%s", (title, expected) => {
    expect(isBreak(title)).toBe(expected);
  });
});

describe("afterBreaks", () => {
  const christmas = {
    sourceId: "club",
    start: new Date("2026-12-19T00:00:00+01:00"),
    end: new Date("2027-01-02T23:59:59.999+01:00"),
  };
  const monday = (className: string, sourceId = "club") => ({
    className,
    sourceId,
    weekday: "MO" as const,
    nextStart: new Date("2026-12-21T17:00:00+01:00"),
    nextEnd: new Date("2026-12-21T18:00:00+01:00"),
    ageRange: { min: null, max: null },
    rankRange: { min: null, max: null },
    type: null,
  });
  const starts = (classes: ReturnType<typeof monday>[]) =>
    afterBreaks(classes, [christmas]).map((c) => c.nextStart);

  it("should move a class in its club's break to the week the break ends", () => {
    expect(starts([monday("Børn")])).toEqual([
      new Date("2027-01-04T17:00:00+01:00"),
    ]);
  });
  it("should keep a class in even weeks in its weeks after the break", () => {
    // Week 1 is odd, so the first even week after the break is week 2
    expect(starts([monday("Kobudo (lige uger)")])).toEqual([
      new Date("2027-01-11T17:00:00+01:00"),
    ]);
  });
  it("should leave another club's classes as they are", () => {
    expect(starts([monday("Børn", "other")])).toEqual([
      new Date("2026-12-21T17:00:00+01:00"),
    ]);
  });
  it("should take a break without an end as its day", () => {
    expect(
      afterBreaks(
        [monday("Børn")],
        [{ sourceId: "club", start: new Date("2026-12-21T00:00:00+01:00") }],
      ).map((c) => c.nextStart),
    ).toEqual([new Date("2026-12-28T17:00:00+01:00")]);
  });
});

describe("danishHolidays", () => {
  const days = (year: number) =>
    danishHolidays(year).map(({ start }) =>
      start.toLocaleDateString("da-DK", { timeZone: "Europe/Copenhagen" }),
    );
  it("should give the holidays around Easter 2027, on 28 March", () => {
    expect(days(2027)).toEqual([
      "1.1.2027",
      "25.3.2027",
      "26.3.2027",
      "28.3.2027",
      "29.3.2027",
      "6.5.2027",
      "16.5.2027",
      "17.5.2027",
      "24.12.2027",
      "25.12.2027",
      "26.12.2027",
      "31.12.2027",
    ]);
  });
  it("should give Easter 2026 on 5 April", () => {
    expect(days(2026)).toContain("5.4.2026");
  });
  it("should move a class on New Year's Eve to the week after, for every club", () => {
    const [moved] = afterBreaks(
      [
        {
          className: "Børn",
          sourceId: "club",
          weekday: "TH" as const,
          nextStart: new Date("2026-12-31T17:00:00+01:00"),
          nextEnd: new Date("2026-12-31T18:00:00+01:00"),
          ageRange: { min: null, max: null },
          rankRange: { min: null, max: null },
          type: null,
        },
      ],
      danishHolidays(2026),
    );
    expect(moved.nextStart).toEqual(new Date("2027-01-07T17:00:00+01:00"));
  });
});

describe("throughHoliday", () => {
  const day = (date: string) => new Date(`${date}T00:00:00+01:00`);
  it.each([
    // The day the holiday starts, to its end in the club's municipality
    ["Juleferie", "2026-12-18", undefined, "8000", "2027-01-04"],
    ["Vinterferie", "2027-02-13", undefined, "8000", "2027-02-22"],
    ["Vinterferie", "2027-02-20", undefined, "9000", "2027-03-01"],
    // A break that gives its end keeps it
    ["Juleferie", "2026-12-18", "2026-12-28", "8000", "2026-12-28"],
    // Nor a break that names no holiday
    ["Klubben lukket", "2026-12-18", undefined, "8000", undefined],
  ])(
    "should take %p from %s to its holiday's end",
    (title, start, end, zip, until) => {
      const pause = throughHoliday(
        { title, start: day(start), ...(end && { end: day(end) }) },
        zip,
      );
      expect(pause.end).toEqual(until ? day(until) : undefined);
    },
  );
});

describe("trainingsInBreaks", () => {
  const now = new Date("2026-12-29T12:00:00+01:00");
  const breaks = [
    {
      title: "Juleferie kun træning ved opslag i kalender",
      start: new Date("2026-12-17T00:00:00+01:00"),
      end: new Date("2027-01-12T00:00:00+01:00"),
      sourceId: "hillerod",
    },
  ];
  const event = (title: string, start: string, sourceId = "hillerod") => ({
    title,
    start: new Date(`${start}T16:00:00+01:00`),
    end: new Date(`${start}T17:30:00+01:00`),
    sourceId,
  });
  it("should give a training in a club's break as a one-off class", () => {
    const [training, ...rest] = trainingsInBreaks(
      [event("juleferietræning 16.00-17.30", "2026-12-30")],
      breaks,
      now,
    );
    expect(rest).toEqual([]);
    expect(training).toMatchObject({
      className: "Juleferietræning",
      weekday: "WE",
      nextStart: new Date("2026-12-30T16:00:00+01:00"),
      oneOff: true,
    });
  });
  it.each([
    // Past the break, before today, or another club's break
    [event("juleferietræning", "2027-01-14")],
    [event("juleferietræning", "2026-12-28")],
    [event("juleferietræning", "2026-12-30", "haslev")],
    // Not a training, or a cancelled one
    [event("Juleafslutning", "2026-12-30")],
    [event("Træning aflyst", "2026-12-30")],
  ])("should leave %p out", (training) => {
    expect(trainingsInBreaks([training], breaks, now)).toEqual([]);
  });
});

describe("likelyBreak", () => {
  it.each([
    ["2026-12-29T17:00:00+01:00", "juleferie"],
    ["2027-01-02T10:00:00+01:00", "juleferie"],
    ["2027-01-04T17:00:00+01:00", undefined],
    ["2027-02-15T17:00:00+01:00", "vinterferie"],
    ["2027-02-22T17:00:00+01:00", "vinterferie"],
    ["2027-03-01T17:00:00+01:00", undefined],
    ["2027-03-22T17:00:00+01:00", "påskeferie"],
    ["2027-07-12T17:00:00+02:00", "sommerferie"],
    ["2027-08-16T17:00:00+02:00", undefined],
    ["2027-10-18T17:00:00+02:00", "efterårsferie"],
    ["2027-11-01T17:00:00+01:00", undefined],
  ])("should find %p in %p", (start, holiday) => {
    expect(likelyBreak(new Date(start))).toBe(holiday);
  });
  it.each([
    ["2027-02-15T17:00:00+01:00", "8000", "vinterferie"],
    ["2027-02-22T17:00:00+01:00", "8000", undefined],
    ["2027-02-15T17:00:00+01:00", "9000", undefined],
    ["2027-02-22T17:00:00+01:00", "2610", "vinterferie"],
    ["2027-02-22T17:00:00+01:00", "9500", undefined],
    ["2027-02-08T17:00:00+01:00", "3700", "vinterferie"],
  ])("should find %p in %s's municipality in %p", (start, zip, holiday) => {
    expect(likelyBreak(new Date(start), zip)).toBe(holiday);
  });
});

describe("breaks on a schedule page", () => {
  // The next start of a page's one class, a Monday or a Wednesday at 17
  const nextStart = (notice: string, weekday: string, now: string) =>
    renderClasses(
      `<div><h3>Træningstider</h3><div>${weekday} 17.00-18.00 Karate</div><p>${notice}</p></div>`,
      new Date(now),
    ).map((c) => c.nextStart);

  it.each([
    [
      "JULEFERIE FRA 17/12-26 – 6/1-27",
      "Onsdag",
      "2026-12-25T10:00:00+01:00",
      "2027-01-13T17:00:00+01:00",
    ],
    [
      "Uge 7 (vinterferie)",
      "Mandag",
      "2027-02-10T10:00:00+01:00",
      "2027-02-22T17:00:00+01:00",
    ],
    [
      "Uge 52-53 | Juleferie",
      "Mandag",
      "2026-12-20T10:00:00+01:00",
      "2027-01-04T17:00:00+01:00",
    ],
    [
      "Lukket frem til den 4. januar 2027",
      "Mandag",
      "2026-12-20T10:00:00+01:00",
      "2027-01-04T17:00:00+01:00",
    ],
    // A break that gives only its end is not yet three weeks before it
    [
      "Lukket frem til den 4. januar 2027",
      "Mandag",
      "2026-12-01T10:00:00+01:00",
      "2026-12-07T17:00:00+01:00",
    ],
    // Training starting again ends a break of three weeks
    [
      "Træningen starter igen mandag den 4. januar 2027.",
      "Onsdag",
      "2026-12-28T10:00:00+01:00",
      "2027-01-06T17:00:00+01:00",
    ],
    [
      "TRÆNINGSTIDERNE FRA DEN 6/1-2027 TIL DEN 24/6-2027:",
      "Onsdag",
      "2026-12-28T10:00:00+01:00",
      "2027-01-06T17:00:00+01:00",
    ],
    [
      "Opstart i 2027 mandag d. 4. Januar",
      "Mandag",
      "2026-12-25T10:00:00+01:00",
      "2027-01-04T17:00:00+01:00",
    ],
    // Long past, in the year it names
    [
      "Opstart i 2023 er d. 4. januar",
      "Mandag",
      "2026-12-25T10:00:00+01:00",
      "2026-12-28T17:00:00+01:00",
    ],
    // A team's start isn't the club's
    [
      "6 januar. Opstart/første træning for Mini karate, børn/unge, ungdomshold",
      "Mandag",
      "2026-12-25T10:00:00+01:00",
      "2026-12-28T17:00:00+01:00",
    ],
    // Not the holiday's day as a third day
    [
      "Påskeferie: 20.–29. marts, til og med 2. påskedag.",
      "Mandag",
      "2027-03-21T10:00:00+01:00",
      "2027-04-05T17:00:00+02:00",
    ],
    // A pause, to the day it gives "til og med"
    [
      "Den ordinære holdtræning holder julepause fra 13. december 2027 til og med 2. januar 2028.",
      "Mandag",
      "2027-12-10T10:00:00+01:00",
      "2028-01-03T17:00:00+01:00",
    ],
    // Each sentence of a line
    [
      "Sommerferie (uge 27–32): 5. juli–15. august. Træningen starter igen mandag den 16. august.",
      "Mandag",
      "2027-07-01T10:00:00+02:00",
      "2027-08-16T17:00:00+02:00",
    ],
    // A label with its day on the line after it
    [
      "Første træning efter ferie:</p><p>MANDAG d. 11 JANUAR 2027",
      "Onsdag",
      "2026-12-28T10:00:00+01:00",
      "2027-01-13T17:00:00+01:00",
    ],
    // A team's first session, not training starting again
    [
      "Træningstider: Hver fredag i perioden 15/1-30/4 2026. Første træning er en gratis prøvetime.",
      "Mandag",
      "2026-12-25T10:00:00+01:00",
      "2026-12-28T17:00:00+01:00",
    ],
    // The days under a heading of days without training
    [
      "DER ER INGEN TRÆNING</p><p>UGE 7 ONSDAG D. 17/2</p><p>UGE 12 ONSDAG D. 24/3",
      "Onsdag",
      "2027-03-20T10:00:00+01:00",
      "2027-03-31T17:00:00+02:00",
    ],
    // Up to a line about training
    [
      "DER ER INGEN TRÆNING</p><p>UGE 7 ONSDAG D. 17/2</p><p>Normal træning i uge 26",
      "Mandag",
      "2027-06-20T10:00:00+02:00",
      "2027-06-21T17:00:00+02:00",
    ],
    [
      "Vi holder lukket onsdag d. 23. december og resten af året.",
      "Onsdag",
      "2026-12-20T10:00:00+01:00",
      "2027-01-06T17:00:00+01:00",
    ],
    [
      "Påskeferie 28. - 6. April",
      "Mandag",
      "2027-03-25T10:00:00+01:00",
      "2027-04-12T17:00:00+02:00",
    ],
    [
      "Mandag d. 15. - søndag d. 21. februar 2027 - Vinterferie",
      "Mandag",
      "2027-02-10T10:00:00+01:00",
      "2027-02-22T17:00:00+01:00",
    ],
  ])(
    "should read %p and move a %s class past it",
    (notice, weekday, now, next) => {
      expect(nextStart(notice, weekday, now)).toEqual([new Date(next)]);
    },
  );

  // A page's one Monday class, moved past the school holidays of the club's
  // municipality if the page says the club keeps them
  const afterHolidays = (notice: string, zip: string, now: string) =>
    afterSchoolHolidays(
      renderClasses(
        `<div><h3>Træningstider</h3><div>Mandag 17.00-18.00 Karate</div><p>${notice}</p></div>`,
        new Date(now),
      ).map((c) => ({ ...c, zip })),
      new Date(now),
    ).map((c) => c.nextStart);

  it.each([
    [
      "Ferieperioden i træningen følger folkeskolens feriekalender.",
      "4760",
      "2026-12-25T10:00:00+01:00",
      "2027-01-04T17:00:00+01:00",
    ],
    // The winter holiday in Aalborg is week 8, in Aarhus week 7, on Bornholm
    // week 6
    [
      "Vi har lukket på helligdage og i skolernes ferie.",
      "9000",
      "2027-02-21T10:00:00+01:00",
      "2027-03-01T17:00:00+01:00",
    ],
    [
      "Vi har lukket på helligdage og i skolernes ferie.",
      "8000",
      "2027-02-14T10:00:00+01:00",
      "2027-02-22T17:00:00+01:00",
    ],
    [
      "Vi har lukket på helligdage og i skolernes ferie.",
      "3700",
      "2027-02-07T10:00:00+01:00",
      "2027-02-15T17:00:00+01:00",
    ],
    [
      "Vi følger ferieplanen for skolerne i Horsens kommune..",
      "8700",
      "2027-07-01T10:00:00+02:00",
      "2027-08-16T17:00:00+02:00",
    ],
    [
      "Klubben er normalt lukket mellem jul og nytår, i skolernes efterårsferie, vinterferie, påskeferie, sommerferie og andre helligdage.",
      "4000",
      "2027-02-21T10:00:00+01:00",
      "2027-03-01T17:00:00+01:00",
    ],
    [
      "(Der er ingen træning på helligdage og når skolerne holder ferie og fridage)",
      "9760",
      "2026-12-25T10:00:00+01:00",
      "2027-01-04T17:00:00+01:00",
    ],
    [
      "Alle dage hvor skolebørn har fri, er der desværre heller ikke træning da skolen er lukket.",
      "8600",
      "2026-12-25T10:00:00+01:00",
      "2027-01-04T17:00:00+01:00",
    ],
    // Only its children's teams keep them
    [
      "Der er ikke træning på børneholdene i skoleferierne og på helligdage.",
      "2200",
      "2026-12-25T10:00:00+01:00",
      "2026-12-28T17:00:00+01:00",
    ],
  ])(
    "should read %p as the schools' holidays in %s",
    (notice, zip, now, next) => {
      expect(afterHolidays(notice, zip, now)).toEqual([new Date(next)]);
    },
  );

  it("should mark the classes of a page that gives its breaks", () => {
    const [marked] = renderClasses(
      "<div><div>Mandag 17.00-18.00 Karate</div><p>Uge 42: efterårsferie - ingen træning</p></div>",
      new Date("2026-12-01T10:00:00+01:00"),
    );
    expect(marked.breaksGiven).toBe(true);
  });

  it.each([
    // A team for the holidays, not a break
    [
      "Sommerferiehold – uge 26:",
      "2027-06-20T10:00:00+02:00",
      "2027-06-21T17:00:00+02:00",
    ],
    // A break for some teams only
    [
      "Vinterferie på børne- og juniorhold 7.- 15. februar",
      "2027-02-07T10:00:00+01:00",
      "2027-02-08T17:00:00+01:00",
    ],
    // A break without its days
    [
      "Derefter holder vi juleferie.",
      "2026-12-20T10:00:00+01:00",
      "2026-12-21T17:00:00+01:00",
    ],
  ])("should not move classes for %p", (notice, now, next) => {
    expect(nextStart(notice, "Mandag", now)).toEqual([new Date(next)]);
  });
});

describe("safeParseTimeRange", () => {
  it.each([
    ["10:00 - 12:00", "10:00", "12:00"],
    ["10:30 - 12:15", "10:30", "12:15"],
    ["10:00 - 12:25", "10:00", "12:25"],
    ["10:35 - 12:00", "10:35", "12:00"],
    ["10:30-12:15", "10:30", "12:15"],
    ["10.30 - 12.15", "10:30", "12:15"],
    ["10:00-12:00", "10:00", "12:00"],
    ["10.00 - 12.00", "10:00", "12:00"],
    ["10.00-12.00", "10:00", "12:00"],
    ["10 - 12", "10:00", "12:00"],
    ["10-12", "10:00", "12:00"],
    ["10:00-12", "10:00", "12:00"],
    ["10.30-12.15", "10:30", "12:15"],
    // A zero too many, a slip
    ["18.100 - 19.40", "18:10", "19:40"],
  ])("%s", (input, start, end) => {
    const range = safeParseTimeRange(input, now);
    expect(range && [danishTime(range.start), danishTime(range.end)]).toEqual([
      start,
      end,
    ]);
  });
});

describe("parseEventsTable", () => {
  const page = fixture("roedovrekarateskole.dk-aktiviteter.html");
  // The date and time in Danish time: "2026-12-15 00:00"
  const danishDateTime = (date: Date) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Copenhagen",
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  const summarise = (html: string, now: Date) =>
    parseEventsTable(html, now).map((e) => [
      danishDateTime(e.start),
      danishDateTime(e.end),
      e.title,
    ]);
  const table = (...dates: string[]) =>
    `<table><tr><th>Dato</th><th>Aktivitet</th></tr>${dates
      .map((date) => `<tr><td>${date}</td><td>Stævne</td></tr>`)
      .join("")}</table>`;
  const startDays = (html: string, now: string) =>
    parseEventsTable(html, new Date(now)).map((e) =>
      danishDateTime(e.start).slice(0, 10),
    );

  it("should handle roedovrekarateskole.dk HTML structure", () => {
    expect(summarise(page, now)).toEqual([
      [
        "2026-08-14 00:00",
        "2026-08-16 23:59",
        "Seminar med Takagi sensei, 7. dan",
      ],
      ["2026-09-12 00:00", "2026-09-12 23:59", "Kaizen Doryoku Cup"],
      // "13. & 15. oktober" is two days, not a range
      ["2026-10-13 00:00", "2026-10-13 23:59", "Efterårsferie"],
      ["2026-10-15 00:00", "2026-10-15 23:59", "Efterårsferie"],
      ["2026-11-21 00:00", "2026-11-21 23:59", "Västra Kid Cup"],
      ["2026-12-08 00:00", "2026-12-08 23:59", "Prøvegraduering, børnehold"],
      ["2026-12-10 00:00", "2026-12-10 23:59", "Prøvegraduering, børnehold"],
      ["2026-12-12 00:00", "2026-12-12 23:59", "Klubmesterskab og julehygge"],
      ["2026-12-15 00:00", "2026-12-15 23:59", "Børnegraduering"],
      ["2026-12-17 00:00", "2026-12-17 23:59", "Voksengraduering"],
      // Over New Year
      ["2026-12-18 00:00", "2027-01-06 23:59", "Juleferie"],
      ["2027-01-07 00:00", "2027-01-07 23:59", "Sæsonstart"],
      ["2027-05-21 00:00", "2027-05-23 23:59", "Seminar med Bob Nash, 7. dan"],
    ]);
  });
  it("should have the location, and the activity's own link if any", () => {
    const events = parseEventsTable(page, now);
    const named = (title: string) => events.find((e) => e.title === title)!;
    expect(named("Seminar med Bob Nash, 7. dan")).toMatchObject({
      location: "Rødovre",
      url: "https://www.roedovrekarateskole.dk/senseinash/",
    });
    // Not its "Tilmelding" link, a form for members
    expect(named("Kaizen Doryoku Cup")).toMatchObject({
      location: "Kolding",
      url: undefined,
    });
  });
  it("should give each event an id of its own", () => {
    const ids = parseEventsTable(page, now).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it.each(["2026-08-01", "2026-12-31", "2027-01-01", "2027-06-15"])(
    "should find the same years all season: %s",
    (day) => {
      expect(summarise(page, new Date(`${day}T12:00:00Z`))).toEqual(
        summarise(page, now),
      );
    },
  );
  it("should find the years of a list of only next year's dates", () => {
    expect(startDays(table("7. januar", "21. maj"), "2026-12-15")).toEqual([
      "2027-01-07",
      "2027-05-21",
    ]);
  });
  it("should not skip a year for rows out of order", () => {
    expect(
      startDays(table("12. december", "8. december", "7. jan."), "2026-12-15"),
    ).toEqual(["2026-12-12", "2026-12-08", "2027-01-07"]);
  });
  it("should leave out rows without a date", () => {
    expect(
      startDays(table("Dato følger", "", "13. og 15. marts"), "2027-02-01"),
    ).toEqual(["2027-03-13", "2027-03-15"]);
  });
  it("should find nothing on a page without such a table", () => {
    expect(
      parseEventsTable(fixture("roedovrekarateskole.dk.html"), now),
    ).toEqual([]);
  });
});

describe("parseViborgKampsportEvents", () => {
  it("should handle viborgkampsport.dk HTML structure", () => {
    expect(
      parseViborgKampsportEvents(
        fixture("viborgkampsport.dk-kalender.html"),
        "https://www.viborgkampsport.dk/",
      ).map((e) => [
        e.start.toISOString(),
        e.end.toISOString(),
        e.title,
        e.url,
      ]),
    ).toEqual([
      [
        "2027-01-29T23:00:00.000Z",
        "2027-01-30T22:59:59.999Z",
        "Julefrokost for karate og BJJ",
        "https://www.viborgkampsport.dk/events/julefrokost/",
      ],
      [
        "2027-04-02T22:00:00.000Z",
        "2027-04-03T21:59:59.999Z",
        "BS Cup",
        "https://www.viborgkampsport.dk/events/bs-cup/",
      ],
      [
        "2027-04-23T22:00:00.000Z",
        "2027-04-24T21:59:59.999Z",
        "Roskilde Cup",
        "https://www.viborgkampsport.dk/events/roskilde-cup/",
      ],
      [
        "2027-04-30T22:00:00.000Z",
        "2027-05-01T21:59:59.999Z",
        "ShinGo Ryu Cup",
        "https://www.viborgkampsport.dk/events/shingo-ryu-cup/",
      ],
      [
        "2027-09-24T22:00:00.000Z",
        "2027-09-25T21:59:59.999Z",
        "Danish Open 2027 - Ashihara Karate",
        "https://www.viborgkampsport.dk/events/danish-open-2026-ashihara-karate/",
      ],
    ]);
  });
});

describe("parsePiranyaEvents", () => {
  // The date and time in Danish time: "2026-12-13 00:00"
  const danishDateTime = (date: Date) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Copenhagen",
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  const summarise = (html: string) =>
    parsePiranyaEvents(html, "https://silkeborgkarateskole.dk/").map((e) => [
      danishDateTime(e.start),
      danishDateTime(e.end),
      e.title,
      e.url,
    ]);

  it("should handle silkeborgkarateskole.dk HTML structure", () => {
    expect(summarise(fixture("silkeborgkarateskole.dk-kalender.html"))).toEqual(
      [
        [
          "2026-12-13 00:00",
          "2026-12-13 23:59",
          "Dan graduering i IOGKF",
          "https://silkeborgkarateskole.dk/events/dan-graduering-i-iogkf-e100",
        ],
        [
          "2026-12-15 00:00",
          "2026-12-15 23:59",
          "Kyu graduering i klubben",
          "https://silkeborgkarateskole.dk/events/kyu-graduering-i-klubben-e152",
        ],
        [
          "2026-12-18 00:00",
          "2026-12-18 23:59",
          "Julefrokost i klubben 2026",
          "https://silkeborgkarateskole.dk/events/julefrokost-i-klubben-2026-e206",
        ],
        [
          "2026-12-22 00:00",
          "2026-12-22 23:59",
          "Sygegraduering i klubben",
          "https://silkeborgkarateskole.dk/events/sygegraduering-i-klubben-e125",
        ],
        [
          "2026-12-31 00:00",
          "2026-12-31 23:59",
          "Nytårskarate - 2027 slag",
          "https://silkeborgkarateskole.dk/events/nytaarskarate-2027-slag-e198",
        ],
        [
          "2027-07-26 00:00",
          "2027-07-26 23:59",
          "Europæisk Gasshuku - Frankrig",
          "https://silkeborgkarateskole.dk/events/europaeisk-gasshuku-frankrig-e157",
        ],
      ],
    );
  });
  it("should take an event's days from its first to its last", () => {
    const card = `<div class="kalender-single-post-wrapper event"><div class="kalender-post-title"><a href="/events/lejr-e1">Lejr</a></div><div class="kalender-post-date"><p>fredag d. 30. jul 2027 - søndag d. 1. aug 2027</p></div></div>`;
    expect(summarise(card)).toEqual([
      [
        "2027-07-30 00:00",
        "2027-08-01 23:59",
        "Lejr",
        "https://silkeborgkarateskole.dk/events/lejr-e1",
      ],
    ]);
  });
  it("should leave out a card without a day", () => {
    const card = `<div class="kalender-single-post-wrapper event"><div class="kalender-post-title"><a href="/events/snart-e2">Snart</a></div><div class="kalender-post-date"><p>Kommer snart</p></div></div>`;
    expect(summarise(card)).toEqual([]);
  });
});

describe("parseYearListEvents", () => {
  // The day in Danish time: "2026-03-07"
  const danishDate = (date: Date) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Copenhagen",
      dateStyle: "short",
    }).format(date);

  it("should give a day's event the time on its line", () => {
    const time = (date: Date) =>
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Europe/Copenhagen",
        dateStyle: "short",
        timeStyle: "short",
      }).format(date);
    expect(
      parseYearListEvents(
        `<h2>2027</h2>
        <p>6. marts kl. 10-14 Stævne</p>
        <p>16. januar - Landsholdstræning kl. 12.00 - 15.30</p>
        <p>Dan graduering</p><p>28. november 2027 kl. 16.00</p>
        <p>2.-4. juli - Sommerlejr kl. 10</p>
        <p>Liv i Lyngby</p><p>Lørdag den 5/9-2027 fra 10-17</p>
        <p>8. maj - Træning for børn fra 6-9 år</p>`,
      ).map((e) => [time(e.start), time(e.end), e.title]),
    ).toEqual([
      ["2027-03-06 10:00", "2027-03-06 14:00", "Stævne"],
      ["2027-01-16 12:00", "2027-01-16 15:30", "Landsholdstræning"],
      ["2027-11-28 16:00", "2027-11-28 23:59", "Dan graduering"],
      ["2027-07-02 00:00", "2027-07-04 23:59", "Sommerlejr kl. 10"],
      ["2027-09-05 10:00", "2027-09-05 17:00", "Liv i Lyngby"],
      ["2027-05-08 00:00", "2027-05-08 23:59", "Træning for børn fra 6-9 år"],
    ]);
  });

  it("should take a day's time and place from the title above its date", () => {
    const time = (date: Date) =>
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Europe/Copenhagen",
        dateStyle: "short",
        timeStyle: "short",
      }).format(date);
    expect(
      parseYearListEvents(
        `<p>Dan kollegie - Saiko 10.30-14.00</p><p>6. februar 2027</p>
        <p>Dan kollegie 10.30 - 14.00 i Saiko, Odense</p><p>8. maj 2027</p>
        <p>Dan kollegie 11.30 - 15.00 AKD, Skovensvej 10, Allerød</p>
        <p>11. september 2027</p>
        <p>Dan kollegie 10.30 - 14.00, Saiko Odense</p><p>20. november 2027</p>
        <p>Dommerkursus 2027</p><p>16. oktober 2027</p>`,
      ).map((e) => [time(e.start), time(e.end), e.title, e.location]),
    ).toEqual([
      [
        "2027-02-06 10:30",
        "2027-02-06 14:00",
        "Dan kollegie - Saiko",
        undefined,
      ],
      ["2027-05-08 10:30", "2027-05-08 14:00", "Dan kollegie", "Saiko, Odense"],
      [
        "2027-09-11 11:30",
        "2027-09-11 15:00",
        "Dan kollegie",
        "AKD, Skovensvej 10, Allerød",
      ],
      ["2027-11-20 10:30", "2027-11-20 14:00", "Dan kollegie", "Saiko Odense"],
      ["2027-10-16 00:00", "2027-10-16 23:59", "Dommerkursus 2027", undefined],
    ]);
  });
  it("should read a date after its weekday, and with its time before the title", () => {
    expect(
      parseYearListEvents(
        `<h2>2027</h2>
        <p>Lørdag d. 16. januar - Graduering</p>
        <p>Søndag den 7. februar: Klubmesterskab</p>
        <p>6. marts kl. 10-14 Stævne</p>
        <p>Fredag 9. april kl. 17.00 - Kata seminar</p>
        <p>lørdag 9.april allerede fra kl. 15</p>`,
      ).map((e) => [danishDate(e.start), danishDate(e.end), e.title]),
    ).toEqual([
      ["2027-01-16", "2027-01-16", "Graduering"],
      ["2027-02-07", "2027-02-07", "Klubmesterskab"],
      ["2027-03-06", "2027-03-06", "Stævne"],
      ["2027-04-09", "2027-04-09", "Kata seminar"],
    ]);
  });
  it("should take each line's days in the year above it", () => {
    expect(
      parseYearListEvents(
        `<h2>2026</h2>
        <h2>Marts<br><span>7.&nbsp; marts - 8. Shobu Ippon Tournament, Hørsholm<br>
        10. - 25. marts - Træning med Sensei Daisuki Watanabe 5. dan</span></h2>
        <h3>19. septemer - Nordic open, Oslo<br>30. dec. - 2. jan. Nytårslejr</h3>
        <h1>2027</h1>
        <h3>30. juni - 4. juli - JKS dk East Coast sommerlejr<br>
        8. - 18. marts Træning med Sensei Watanabe</h3>`,
      ).map((e) => [danishDate(e.start), danishDate(e.end), e.title]),
    ).toEqual([
      ["2026-03-07", "2026-03-07", "8. Shobu Ippon Tournament, Hørsholm"],
      [
        "2026-03-10",
        "2026-03-25",
        "Træning med Sensei Daisuki Watanabe 5. dan",
      ],
      ["2026-09-19", "2026-09-19", "Nordic open, Oslo"],
      ["2026-12-30", "2027-01-02", "Nytårslejr"],
      ["2027-06-30", "2027-07-04", "JKS dk East Coast sommerlejr"],
      ["2027-03-08", "2027-03-18", "Træning med Sensei Watanabe"],
    ]);
  });

  it("should not take a note under a date for its place", () => {
    expect(
      parseYearListEvents(
        `<p>GRADUERING KYU</p><p>10. JUNI 2026</p>
        <p>TILLYKKE til jer - FLOT GÅET</p>`,
      ).map((e) => [danishDate(e.start), e.title, e.location]),
    ).toEqual([["2026-06-10", "GRADUERING KYU", undefined]]);
  });
  it("should read a NemTilmeld list's events, but not its fees", () => {
    expect(
      parseNemtilmeldEvents(
        readFileSync("fixtures/esbjergkarateklub.nemtilmeld.dk.html", "utf8"),
      ).map((e) => [e.start.toISOString(), e.end.toISOString(), e.title]),
    ).toEqual([
      [
        "2027-04-24T08:00:00.000Z",
        "2027-04-24T15:30:00.000Z",
        "Jack Heritage UK - Karate kata flowdrills and more",
      ],
      [
        "2027-06-26T08:30:00.000Z",
        "2027-06-27T14:00:00.000Z",
        "Karatepraxis / Christian wedewardt seminar",
      ],
    ]);
  });
  it("should take a date in numbers under its title", () => {
    expect(
      parseYearListEvents(
        readFileSync("fixtures/lyngbykarate.dk-aktiviteter.html", "utf8"),
      ).map((e) => [danishDate(e.start), e.title]),
    ).toEqual([
      ["2026-08-16", "Niels Sensei 50 års karate jubilæum"],
      ["2026-09-05", "Liv i Lyngby"],
      // Its year from the date above: "Den 3/10 kl 9-12"
      ["2026-10-03", "Fællestræning Shotogakusha dojo"],
      ["2025-12-14", "Jubilæumstræning"],
    ]);
  });
  it("should take a date on its own line with the title beside it", () => {
    expect(
      parseYearListEvents(
        `<p>Næste aktivitet</p><p>JKS National Dan graduering</p>
        <p>Honbu Dojo, Struer</p><p>28. november 2026 kl. 16.00</p>
        <h3>JKS træninger</h3><p>JKS Danmark Instruktørtræning I</p>
        <p>21. februar 2026 (kl. 11.00-15.30)</p><p>JKS DK Honbu Dojo</p>
        <p>JKS Åben Kata weekend</p><p>m. Sensei Arimoto 5.Dan JKS</p>
        <p>11.- 12.april 2026</p><p>Bushi, 3200 Helsinge</p>
        <p>Fastelavn</p><p>22. februar 2026</p>
        <p>JKS Asai Cup</p><p>7. November 2026</p>
        <p>Klubben er lukket!</p><p>Vinterferie</p>
        <h2>2027</h2><p>31. oktober</p><p>Shotokan Cup</p>
        <p>BS Cup 3. april 2027</p><p>Publiceret: 25. januar 2025</p>
        <p>HUSK KONTINGENT FØR</p><p>d. 15. JANUAR 2027</p>`,
      ).map((e) => [
        danishDate(e.start),
        danishDate(e.end),
        e.title,
        e.location,
      ]),
    ).toEqual([
      [
        "2026-11-28",
        "2026-11-28",
        "JKS National Dan graduering",
        "Honbu Dojo, Struer",
      ],
      [
        "2026-02-21",
        "2026-02-21",
        "JKS Danmark Instruktørtræning I",
        "JKS DK Honbu Dojo",
      ],
      [
        "2026-04-11",
        "2026-04-12",
        "JKS Åben Kata weekend m. Sensei Arimoto 5.Dan JKS",
        "Bushi, 3200 Helsinge",
      ],
      ["2026-02-22", "2026-02-22", "Fastelavn", undefined],
      ["2026-11-07", "2026-11-07", "JKS Asai Cup", undefined],
      ["2027-10-31", "2027-10-31", "Shotokan Cup", undefined],
      ["2027-04-03", "2027-04-03", "BS Cup", undefined],
    ]);
  });

  it("should take no places in a list where most dates have none", () => {
    expect(
      parseYearListEvents(
        `<p>» Tilmelding til Dangraduering d. 24. januar 2027</p>
        <h3>Kalender</h3><p>Dangraduering 1.-3. dan</p><p>24. januar 2027</p>
        <p>SKIF Generalforsamling 2027</p><p>14. marts 2027</p>
        <p>Shihan Manabu Murakami i Danmark</p><p>15. april 2027</p>
        <p>Program følger</p><p>Dommerkursus 2027</p><p>16. oktober 2027</p>
        <h2>SKIF Danmark</h2><p>Kalender</p>`,
      ).map((e) => [danishDate(e.start), e.title, e.location]),
    ).toEqual([
      ["2027-01-24", "Dangraduering 1.-3. dan", undefined],
      ["2027-03-14", "SKIF Generalforsamling 2027", undefined],
      ["2027-04-15", "Shihan Manabu Murakami i Danmark", undefined],
      ["2027-10-16", "Dommerkursus 2027", undefined],
    ]);
  });

  it("should take the year the titles name, without a year above them", () => {
    expect(
      parseYearListEvents(
        `<div class="acc"><button>25. April Asian Championships</button>
        <div><p>25. - 26. April Tashkent, Uzbekistan</p></div></div>
        <div class="acc"><button>28. Marts - Landsholdstræning</button></div>
        <div class="acc"><button>28. Marts: Påskeferie</button></div>
        <div class="acc"><button>2. Juli: Sommerlejr 2026</button></div>`,
      ).map((e) => [
        danishDate(e.start),
        danishDate(e.end),
        e.title,
        e.location,
      ]),
    ).toEqual([
      [
        "2026-04-25",
        "2026-04-26",
        "Asian Championships",
        "Tashkent, Uzbekistan",
      ],
      ["2026-03-28", "2026-03-28", "Landsholdstræning", undefined],
      ["2026-03-28", "2026-03-28", "Påskeferie", undefined],
      ["2026-07-02", "2026-07-02", "Sommerlejr 2026", undefined],
    ]);
  });

  it("should leave out dates before a year's heading", () => {
    expect(parseYearListEvents("<p>5. januar - Træning starter</p>")).toEqual(
      [],
    );
  });
  // The clubs' and federations' calendar pages it reads
  it.each([
    "karate-akademi.dk-kalender.html",
    "helsingorkarate.dk-begivenheder.html",
    "aarhus.ashihara.dk-kalender.html",
    "ashihara.dk-kalender.html",
    "kaigankarate.net-info.html",
    "kyokushin.org-begivenheder.html",
    "jkskarate.dk-kalender.html",
    "struerkarate.dk-kalender.html",
    "horsholmkarate.dk-kalender.html",
  ])("page %s", (name) => {
    expect(parseYearListEvents(fixture(name))).toMatchSnapshot();
  });
});

describe("withoutMisdatedCopies", () => {
  it("should leave out an event's copy in a later year", () => {
    expect(
      withoutMisdatedCopies([
        {
          title: "Karate seminar Sandra Sanchez",
          start: "2027-03-20T13:00",
          end: "2027-03-21T12:00",
        },
        {
          title: "Karate seminar med Sandra Sanchez",
          start: "2029-03-20T13:00",
          end: "2029-03-21T12:00",
          linkEvent: "ProfileEventEnrollment.aspx?EventID=85",
        },
        {
          title: "Shin Go Ryu Cup 2027",
          start: "2027-05-01T08:00",
          end: "2027-05-01T16:00",
        },
        {
          title: "Shin Go Ryu Cup 2027",
          start: "2028-05-01T08:00",
          end: "2028-05-01T16:00",
        },
      ]),
    ).toEqual([
      {
        title: "Karate seminar Sandra Sanchez",
        start: "2027-03-20T13:00",
        end: "2027-03-21T12:00",
        linkEvent: "ProfileEventEnrollment.aspx?EventID=85",
      },
      {
        title: "Shin Go Ryu Cup 2027",
        start: "2027-05-01T08:00",
        end: "2027-05-01T16:00",
      },
    ]);
  });

  it("should keep an event on the same date every year", () => {
    const events = [
      // Both on weekdays
      {
        title: "Nytårstræning",
        start: "2026-12-31T10:00",
        end: "2026-12-31T12:00",
      },
      {
        title: "Nytårstræning",
        start: "2027-12-31T10:00",
        end: "2027-12-31T12:00",
      },
      // Both at weekends
      {
        title: "Juleafslutning",
        start: "2027-12-19T10:00",
        end: "2027-12-19T12:00",
      },
      {
        title: "Juleafslutning",
        start: "2032-12-19T10:00",
        end: "2032-12-19T12:00",
      },
      // Another event
      {
        title: "Graduering",
        start: "2027-03-20T13:00",
        end: "2027-03-20T15:00",
      },
      {
        title: "Sommerlejr",
        start: "2029-03-20T13:00",
        end: "2029-03-20T15:00",
      },
    ];
    expect(withoutMisdatedCopies(events)).toEqual(events);
  });
});

describe("parseDatedListEvents", () => {
  // Shin Go Ryu's calendar, which it reads live
  it("should read shingoryu.dk-kalender.html", () => {
    expect(
      parseDatedListEvents(fixture("shingoryu.dk-kalender.html")),
    ).toMatchSnapshot();
  });
  it("should read dates with dots or slashes, after a weekday, with a dash or colon before the title", () => {
    expect(
      parseDatedListEvents(
        `<p>16.01.2027 Graduering</p>
        <p>Lørdag 06/03/2027 - Klubmesterskab</p>
        <p>24/4-2027: Forårslejr</p>
        <p>31.13.2027 Ikke en dato</p>`,
      ).map((e) => [e.start.toISOString().slice(0, 10), e.title]),
    ).toEqual([
      ["2027-01-15", "Graduering"],
      ["2027-03-05", "Klubmesterskab"],
      ["2027-04-23", "Forårslejr"],
    ]);
  });
  it("should take each numbered date's title, over its lines", () => {
    expect(
      parseDatedListEvents(
        `<p>2026</p>
        <p>7-11-2026 Bushido Cup<br>Kampstævne i Helsingør</p>
        <p>28-11-2026 Sort- og<br>brunbæltegraduering kl<br>13,00</p>
        <p>15-12-2026 Minigraduering kl 17</p>
        <p>2027</p><p>4-1-2027</p><p>Træningsopstart</p>
        <p>1-5-2027 ShingoryCup</p><p>2028</p>
        <p>Børnehold: 17.00-18.30</p>`,
      ).map((e) => [e.start.toISOString(), e.title]),
    ).toEqual([
      ["2026-11-06T23:00:00.000Z", "Bushido Cup Kampstævne i Helsingør"],
      // …starting at its time: "kl 13,00"
      ["2026-11-28T12:00:00.000Z", "Sort- og brunbæltegraduering"],
      ["2026-12-15T16:00:00.000Z", "Minigraduering"],
      ["2027-01-03T23:00:00.000Z", "Træningsopstart"],
      ["2027-04-30T22:00:00.000Z", "ShingoryCup"],
    ]);
  });
});

describe("parseTribeEvents", () => {
  const event = (fields: Partial<TribeEvent>): TribeEvent => ({
    id: 1,
    url: "https://middelfartkarate.dk/event/tori-kata-cup/",
    title: "Tori kata cup",
    all_day: true,
    start_date: "2024-04-20 00:00:00",
    end_date: "2024-04-20 23:59:59",
    venue: [],
    ...fields,
  });
  const summarise = (events: TribeEvent[]) =>
    parseTribeEvents(events).map((e) => [
      e.start.toISOString(),
      e.end.toISOString(),
      e.title,
      e.location,
    ]);

  it("should take an all-day event's days in Danish time", () => {
    expect(
      summarise([
        event({
          title: "EKO seminar Stara Wiess dojo Polen",
          start_date: "2024-03-15 00:00:00",
          end_date: "2024-03-17 23:59:59",
        }),
      ]),
    ).toEqual([
      [
        "2024-03-14T23:00:00.000Z",
        "2024-03-17T22:59:59.999Z",
        "EKO seminar Stara Wiess dojo Polen",
        undefined,
      ],
    ]);
  });

  it("should take a time in Danish time", () => {
    expect(
      summarise([
        event({
          title: "Generalforsamling",
          all_day: false,
          start_date: "2026-03-26 19:00:00",
          end_date: "2026-03-26 20:00:00",
        }),
      ]),
    ).toEqual([
      [
        "2026-03-26T18:00:00.000Z",
        "2026-03-26T19:00:00.000Z",
        "Generalforsamling",
        undefined,
      ],
    ]);
  });

  it("should decode the title and give the venue", () => {
    expect(
      summarise([
        event({
          title: "Klubfest &#038; Kick it",
          venue: {
            venue: "Saiko",
            address: "Stærmosegårdsvej 40 B",
            city: "Odense",
          },
        }),
      ]),
    ).toEqual([
      [
        "2024-04-19T22:00:00.000Z",
        "2024-04-20T21:59:59.999Z",
        "Klubfest & Kick it",
        "Saiko, Stærmosegårdsvej 40 B, Odense",
      ],
    ]);
  });
});

describe("parseIcsEvents", () => {
  // Ronin Karate's Google Calendar, which it reads live
  it("should read roninkarate.dk-calendar.ics", () => {
    expect(
      parseIcsEvents(fixture("roninkarate.dk-calendar.ics")).map((e) => [
        e.start.date.toISOString(),
        e.end?.date.toISOString(),
        e.summary,
        e.location,
      ]),
    ).toMatchSnapshot();
  });
  const ics = (...lines: string[]) =>
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:test",
      "BEGIN:VEVENT",
      "UID:test",
      "DTSTAMP:20260101T000000Z",
      "SUMMARY:Roskilde Cup",
      ...lines,
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ].join("\r\n");
  // The date and time in Danish time: "2027-04-24 23:59"
  const danishDateTime = (date: Date) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Copenhagen",
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  const endOf = (...lines: string[]) =>
    danishDateTime(parseIcsEvents(ics(...lines))[0].end.date);

  it.each([
    // An all-day event's end is the day after it, as in Google Calendar's
    [
      "a day",
      ["DTSTART;VALUE=DATE:20270424", "DTEND;VALUE=DATE:20270425"],
      "2027-04-24 23:59",
    ],
    [
      "days",
      ["DTSTART;VALUE=DATE:20260814", "DTEND;VALUE=DATE:20260817"],
      "2026-08-16 23:59",
    ],
    [
      "a day, ending as it starts",
      ["DTSTART;VALUE=DATE:20270424", "DTEND;VALUE=DATE:20270424"],
      "2027-04-24 23:59",
    ],
    [
      "a day without an end",
      ["DTSTART;VALUE=DATE:20270424"],
      "2027-04-24 23:59",
    ],
    [
      "a day without VALUE=DATE",
      ["DTSTART:20270424", "DTEND:20270425"],
      "2027-04-24 23:59",
    ],
    [
      "a time",
      ["DTSTART:20270424T080000Z", "DTEND:20270424T150000Z"],
      "2027-04-24 17:00",
    ],
    ["a time without an end", ["DTSTART:20270424T080000Z"], "2027-04-24 23:59"],
  ])("should end %s on its last day", (_, lines, end) => {
    expect(endOf(...lines)).toBe(end);
  });
  it("should leave out a repeating entry", () => {
    expect(
      parseIcsEvents(
        ics(
          "DTSTART:20250811T150000Z",
          "DTEND:20250811T160000Z",
          "RRULE:FREQ=WEEKLY;UNTIL=20270704T215959Z;BYDAY=MO",
        ),
      ),
    ).toEqual([]);
  });
  // Jundokan København's Mondays, and the first Monday after Christmas added
  // by hand. An entry repeating every year doesn't make its title a class's
  it("should leave out a single entry with a weekly entry's title", () => {
    const entry = (uid: string, summary: string, ...lines: string[]) => [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      "DTSTAMP:20260101T000000Z",
      `SUMMARY:${summary}`,
      ...lines,
      "END:VEVENT",
    ];
    const calendar = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:test",
      ...entry(
        "mondays",
        "Børne/ungdomshold (begyndere/øvede)",
        "DTSTART:20260907T153000Z",
        "DTEND:20260907T163000Z",
        "RRULE:FREQ=WEEKLY;UNTIL=20270531T215959Z;BYDAY=MO",
      ),
      ...entry(
        "added",
        "Børne/ungdomshold (begyndere/øvede) ",
        "DTSTART:20270104T163000Z",
        "DTEND:20270104T173000Z",
      ),
      ...entry(
        "yearly",
        "Sommerlejr",
        "DTSTART;VALUE=DATE:20250705",
        "RRULE:FREQ=YEARLY",
      ),
      ...entry("camp", "Sommerlejr", "DTSTART;VALUE=DATE:20270703"),
      "END:VCALENDAR",
      "",
    ].join("\r\n");
    expect(parseIcsEvents(calendar).map((e) => e.summary)).toEqual([
      "Sommerlejr",
    ]);
  });
});

describe("danishYearAndMonth", () => {
  it.each([
    // Midnight on the 1st in Denmark is the evening before in UTC
    ["2024-03-31T22:00:00.000Z", { year: 2024, month: 3 }],
    ["2023-12-31T23:00:00.000Z", { year: 2024, month: 0 }],
    ["2024-01-31T23:15:00.000Z", { year: 2024, month: 1 }],
    ["2024-01-31T22:59:59.999Z", { year: 2024, month: 0 }],
  ])("%s", (time, expected) => {
    expect(danishYearAndMonth(new Date(time))).toEqual(expected);
  });
});

describe("mostUsedTitle", () => {
  const titleOf = (...events: [sourceId: string, title: string][]) =>
    mostUsedTitle(
      events.map(([sourceId, title]) => ({ sourceId, title })),
      ["dku", "jks"],
    ).title;
  it("should be the tournament's, not a club's note to its team", () => {
    expect(
      titleOf(
        ["hillerod", "Shobu ippon stævne for stævnehold"],
        ["gilleleje", "COACH: 8. Shobu Ippon Tournament"],
        ["taifu", "Shobu Ippon Tournament"],
        ["karatestaevner", "8. Shobu Ippon Tournament"],
        ["shobu-ippon", "8 Shobu Ippon Tournament"],
      ),
    ).toBe("8. Shobu Ippon Tournament");
  });
  it("should write an ordinal with its full stop, whichever comes first", () => {
    expect(
      titleOf(
        ["shobu-ippon", "9 Shobu Ippon Tournament"],
        ["karatestaevner", "9. Shobu Ippon Tournament"],
      ),
    ).toBe("9. Shobu Ippon Tournament");
  });
  it("should count a title with its year as the one without", () => {
    expect(
      titleOf(
        ["bushi", "Danmarksmesterskaberne 2024 hjælper"],
        ["gladsaxe", "Danmarksmesterskaberne 2024"],
        ["sportskarate", "Danmarksmesterskaberne"],
      ),
    ).toBe("Danmarksmesterskaberne 2024");
  });
  it("should count a source once", () => {
    expect(
      titleOf(
        ["a", "Gladsaxe Cup"],
        ["b", "Stævne i Gladsaxe"],
        ["b", "Stævne i Gladsaxe"],
      ),
    ).toBe("Gladsaxe Cup");
  });
  it("should keep the federation the first title names", () => {
    expect(
      titleOf(
        ["union", "DKU Kataseminar"],
        ["kenzoku", "Kataseminar"],
        ["roskilde", "Kataseminar"],
      ),
    ).toBe("DKU Kataseminar");
  });
  it("should be a plain title over a more used one with a detail", () => {
    expect(
      titleOf(
        ["a", "JKA CAMP"],
        ["b", "Camp - 1 dag"],
        ["c", "Camp - 1 dag"],
        ["d", "Bura Shihan Camp"],
      ),
    ).toBe("Bura Shihan Camp");
  });
  it("should be the first when none is plain", () => {
    expect(titleOf(["a", "JKA CAMP"], ["b", "Camp - 1 dag"])).toBe("JKA CAMP");
  });
});

describe("namesBoth", () => {
  it.each([
    [
      "Oyama Cup og Danmarksmesterskaberne/Fyn Open 2021",
      "Oyama Cup",
      "Danmarksmesterskaberne i knockdown + Fyn Open",
    ],
  ])("%s is both %s and %s", (title, a, b) => {
    expect(namesBoth(title, a, b)).toBe(true);
    expect(namesBoth(title, b, a)).toBe(true);
  });
  it.each([
    // One championship, whose name has two parts
    [
      "Danmarksmesterskaberne og Fyn Open",
      "Danmarksmesterskaberne/Fyn Open",
      "Danmarksmesterskaberne og Fyn Open 2026",
    ],
    // One cup's two days
    [
      "Gladsaxe Karate Cup 2026",
      "Gladsaxe Karate Cup 2026 - Day 1 - Minimum age 14",
      "Gladsaxe Karate Cup 2026 - Day 2 - Age 7-13",
    ],
    ["Kaizen Danish Open", "Kaisen Open", "Kaizen Open"],
  ])("%s isn't both %s and %s", (title, a, b) => {
    expect(namesBoth(title, a, b)).toBe(false);
  });
});

describe("canBeSameCamp", () => {
  it.each([
    ["Sommerlejr 2026", "WKB Danish summer camp 2026", true],
    ["Sommerlejr Præstø", "DAO sommerlejr - Bosei", true],
    ["Børnelejr", "DKU Børne- og juniorlejr", true],
    ["DKU Børne- og juniorlejr", "Sort- & brunbæltelejr", false],
    ["Sommerlejr", "Oyama Cup", false],
    ["Sommerlejr", "Campus Cup", false],
  ])("%s and %s: %s", (a, b, same) => {
    expect(canBeSameCamp(a, b)).toBe(same);
  });
});

describe("compareEventTitles", () => {
  // Below this, events on the same days are one (getSortedEvents)
  const sameEvent = 0.3;
  it.each([
    // The same name, written together or apart
    ["Jule Karate Camp", "JULEkarateCAMP"],
    ["Drage Cup", "DrageCup"],
    ["Drage Cup", "Dragecup"],
    // …and with the year
    ["TIGER CUP", "TigerCup 2015"],
    ["Shin Go Ryu cup", "Shingoryu Cup"],
    ["BS-cup", "BS Cup 2027"],
    ["Oyama Cup 2026", "Oyama Cup"],
    ["Gladsaxe Karate Cup 2027", "Gladsaxe Karate Cup"],
    // A short name as itself, or leading
    ["CUP 2019", "Cup"],
    ["DM 2026", "DM"],
    ["VM", "VM i Tokyo"],
    // A federation by its name or its abbreviation
    ["Dansk Karate Union Sommerlejr 2025", "DKU sommerlejr 2025"],
    ["Dansk Karate Forbund dommerkursus", "DKarF Dommerkursus"],
    // Kumite by its Danish word
    ["DKU Kumite samling", "Kampsamling"],
    ["DKU kumite-samling", "DKU Kampsamling"],
  ])("%s is %s", (a, b) => {
    expect(compareEventTitles(a, b)).toBeLessThan(sameEvent);
  });
  it.each([
    ["Kaizen Danish Open", "Kaizen Sakura Doryoku Cup"],
    ["Dangraduering", "Gasshuku"],
    // On the same day, from the same club
    ["Asai Cup 2025", "Shotokan Cup 2025"],
    // Not by their year
    ["Lion Cup 2026", "Shoshinsha Cup 2026"],
    ["Danmarksmesterskaber 2026", "Dangraduering 2026"],
    ["Håndbold hjemmekamp Herrer s4", "Håndbold hjemmekamp old-girls"],
    ["Sake smagning for voksne medlemmer", "middag for voksne medlemmer"],
    // A short name is in many longer ones
    ["CUP 2019", "Suhari Cup"],
    ["CUP 2019", "SKIF Cup 2019"],
    ["EM", "Karate seminar"],
  ])("%s isn't %s", (a, b) => {
    expect(compareEventTitles(a, b)).toBeGreaterThanOrEqual(sameEvent);
  });
});

describe("internationalChampionship", () => {
  it.each([
    ["EKO EM", "EM"],
    ["EM Lithauen", "EM"],
    ["EM voksne, U21 og J18", "EM"],
    ["EKO Europamesterskab", "EM"],
    ["JKS European Championship 2014", "EM"],
    ["VM i Tokyo", "VM"],
    ["WM Matsuyama", "VM"],
    ["JKA Verdensmesterskaberne", "VM"],
    ["World Championship 2025", "VM"],
    ["Nordic Championship", "NM"],
    ["Nordiske mesterskaber i Ålborg", "NM"],
    ["NM (Gøteborg)", "NM"],
    ["Danmarksmesterskaberne", undefined],
    ["Nordic Open", undefined],
    ["Karate seminar", undefined],
    ["Central Europe Open 2022", undefined],
    // Only the letters as a word, in capitals
    ["Sommerlejr med em", undefined],
    ["JEMS Cup", undefined],
  ])("%s is %s", (title, championship) => {
    expect(internationalChampionship(title)).toBe(championship);
  });
});

describe("isGenericTitle", () => {
  const federations = ["dao", "jks", "dku", "skif", "iogkf", "dkarf"];
  it.each([
    "Sommerlejr",
    "Sommerlejr 2024",
    "DAO Sommerlejr 2024",
    "JKS Sommerlejr",
    "Sommerlejer",
    "DKU Vinterlejr 2027",
    "Summer Camp 2026",
    "JKS SummerCamp 2026",
    "Gasshuku",
    "Kata Seminar",
    "Sommerlejr for børn og voksne",
  ])("%s only names a kind of event", (title) => {
    expect(isGenericTitle(title, federations)).toBe(true);
  });
  it.each([
    "Sommerlejr - Ebeltoft",
    "Sommerlejr kalundborg",
    "SABAKI CAMP",
    "International Bura Shihan Camp",
    "Seminar med Bob Nash",
    "JKS Sommerlejer Opsparingskonto",
    "Oyama Cup",
    "Danmarksmesterskaberne",
    "2024",
  ])("%s names an event", (title) => {
    expect(isGenericTitle(title, federations)).toBe(false);
  });
});

describe("shareName", () => {
  it.each([
    ["Seminar med Bob Nash, 7. dan", "Bob Nash seminar Rødovre - fra 3. kyu"],
    ["DKU Sort- og brunbæltelejr", "Sort- og brunbælte seminar"],
    ["Kaizen Kiuku cup - børn", "Kaizen Kiku Doryoku Cup 2024"],
    ["Frokost på Dyrehavsbakken", "Dyrehavsbakken frokost"],
  ])("%s and %s share a name", (a, b) => {
    expect(shareName(a, b)).toBe(true);
  });
  it.each([
    // Only part of a word
    ["Fitnessboksning", "Kickboksning"],
    // Only words for a kind of event, a club, filler or a year
    ["Sommerlejr 2027", "Sommerlejr for børn 2027"],
    ["Herning Karateklub Gasshuku", "Vejle Karateklub Gasshuku"],
    ["Kata Seminar", "Kumite Seminar"],
    // Too short
    ["DKU Cup", "DKU Open"],
  ])("%s and %s don't", (a, b) => {
    expect(shareName(a, b)).toBe(false);
  });
});

describe("withDaysJoined", () => {
  const calendar = "https://example.dk/kalender";
  // An entry from 18:00 to 19:30 in Danish time on the day
  const entry = (title: string, day: string, sourceCalendarUrl = calendar) => ({
    title,
    start: fromDanishTime(`${day} 18:00`),
    end: fromDanishTime(`${day} 19:30`),
    sourceCalendarUrl,
  });
  // The title and the days or times in Danish time: "2025-03-09 00:00"
  const summarise = (events: ReturnType<typeof entry>[]) =>
    withDaysJoined(events).map((e) => [
      e.title,
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Europe/Copenhagen",
        dateStyle: "short",
        timeStyle: "short",
      }).formatRange(e.start, e.end),
    ]);

  it("should join one event's days into them whole", () => {
    expect(
      summarise([
        entry("Træning med Kagawa Shihan", "2025-03-09"),
        entry("BS Cup", "2025-03-08"),
        entry("Træning med Kagawa Shihan", "2025-03-10"),
      ]),
    ).toEqual([
      ["Træning med Kagawa Shihan", "2025-03-09 00:00 – 2025-03-10 23:59"],
      ["BS Cup", "2025-03-08 18:00–19:30"],
    ]);
  });
  it("should keep entries with a day between them", () => {
    expect(
      summarise([
        entry("Gæstetræning med Lacho Sensei", "2018-04-09"),
        entry("Gæstetræning med Lacho Sensei", "2018-04-11"),
      ]),
    ).toEqual([
      ["Gæstetræning med Lacho Sensei", "2018-04-09 18:00–19:30"],
      ["Gæstetræning med Lacho Sensei", "2018-04-11 18:00–19:30"],
    ]);
  });
  it("should join one day's entries into their times", () => {
    expect(
      summarise([
        entry("Weekendlejr", "2014-09-12"),
        {
          ...entry("Weekendlejr", "2014-09-12"),
          end: fromDanishTime("2014-09-12 22:00"),
        },
      ]),
    ).toEqual([["Weekendlejr", "2014-09-12 18:00–22:00"]]);
  });
  it("should keep entries a week apart, or from other calendars", () => {
    expect(
      summarise([
        entry("Kumite samling", "2027-01-09"),
        entry("Kumite samling", "2027-01-16"),
        entry("Kumite samling", "2027-01-10", "https://example.dk/andet"),
      ]).map(([title, time]) => `${title} ${time}`),
    ).toEqual([
      "Kumite samling 2027-01-09 18:00–19:30",
      "Kumite samling 2027-01-16 18:00–19:30",
      "Kumite samling 2027-01-10 18:00–19:30",
    ]);
  });
});

describe("withoutClasses", () => {
  const calendar = "https://example.dk/kalender";
  // An event with the title on each of the days, in Danish time
  const listed = (
    title: string,
    days: string[],
    sourceCalendarUrl = calendar,
  ) =>
    days.map((day) => ({
      title,
      start: new Date(+new TZDate(`${day}T17:00`, "Europe/Copenhagen")),
      sourceCalendarUrl,
    }));
  const titles = (events: ReturnType<typeof listed>) =>
    withoutClasses(events).map((event) => event.title);

  it("should leave out a weekly class", () => {
    expect(
      titles([
        ...listed("Begynder børn", [
          "2027-01-05",
          "2027-01-12",
          "2027-01-19",
          "2027-01-26",
        ]),
        ...listed("Gasshuku", ["2027-01-23"]),
      ]),
    ).toEqual(["Gasshuku"]);
  });
  it("should leave out a fortnightly class, whatever its title's case", () => {
    expect(
      titles([
        ...listed("Nybegyndere / Let øvede - VOK", [
          "2027-01-05",
          "2027-01-19",
        ]),
        ...listed("nybegyndere / let øvede - vok", [
          "2027-02-02",
          "2027-02-16",
        ]),
      ]),
    ).toEqual([]);
  });
  it("should keep events that don't come that often", () => {
    expect(
      titles([
        // Every year
        ...listed("BS Cup", [
          "2024-04-06",
          "2025-04-05",
          "2026-04-04",
          "2027-04-03",
        ]),
        // Every month
        ...listed("Kumite samling", [
          "2027-01-09",
          "2027-02-06",
          "2027-03-06",
          "2027-04-03",
        ]),
        // Once for each of its days
        ...listed("Sommerlejr", [
          "2027-07-05",
          "2027-07-06",
          "2027-07-07",
          "2027-07-08",
        ]),
        // In three weeks
        ...listed("Kata kursus", ["2027-01-05", "2027-01-12", "2027-01-19"]),
      ]),
    ).toEqual([
      ...Array(4).fill("BS Cup"),
      ...Array(4).fill("Kumite samling"),
      ...Array(4).fill("Sommerlejr"),
      ...Array(3).fill("Kata kursus"),
    ]);
  });
  it("should count each calendar's events by themselves", () => {
    expect(
      titles([
        ...listed("Kata", ["2027-01-05", "2027-01-12"], "https://a.dk/"),
        ...listed("Kata", ["2027-01-19", "2027-01-26"], "https://b.dk/"),
      ]),
    ).toEqual(["Kata", "Kata", "Kata", "Kata"]);
  });
});

describe("groupEvents", () => {
  const federationsByClub: Record<string, string[]> = {
    ashihara: ["dao"],
    bosatsu: ["dkarf"],
    bs: ["wkb"],
    bushi: ["jks", "dkarf"],
    dku: ["dku"],
    gilleleje: ["jks"],
    gladsaxe: ["dkarf", "dif"],
    hadsund: ["dao", "dgi"],
    hillerod: ["jka"],
    horsholm: ["jks"],
    kenzoku: ["dku", "dgi"],
    niva: ["wkb"],
    roskilde: ["dku", "dif"],
    setonline: ["dkarf"],
    taifu: ["dkarf"],
    // A platform, with any club's events
    karatestaevner: [],
  };
  // A club's event on a day, "2026-09-18", or from one to another,
  // "2026-09-18/2026-09-20", whole days unless it has its times, "10:00-16:00"
  // or "18:00" without an end
  const event = (
    sourceId: string,
    title: string,
    days: string,
    {
      times,
      location,
      calendar = "kalender",
    }: { times?: string; location?: string; calendar?: string } = {},
  ): ListedEvent => {
    if (!federationsByClub[sourceId]) throw new Error(`No club ${sourceId}`);
    const [first, last = first] = days.split("/");
    const [from, to] = times?.split("-") ?? ["00:00", "23:59"];
    return {
      sourceId,
      title,
      start: fromDanishTime(`${first} ${from}`),
      end: to ? fromDanishTime(`${last} ${to}`) : undefined,
      location,
      federation: federationsByClub[sourceId],
      sourceCalendarUrl: `https://${sourceId}.dk/${calendar}`,
    };
  };
  const label = (e: ListedEvent) => `${e.sourceId}: ${e.title}`;
  const inEveryOrder = <T>(items: T[]): T[][] =>
    items.length < 2
      ? [items]
      : items.flatMap((item, i) =>
          inEveryOrder(items.toSpliced(i, 1)).map((rest) => [item, ...rest]),
        );
  // The groups the events come in, however they're ordered to begin with
  const expectGroups = (events: ListedEvent[], groups: string[][]) => {
    const sorted = (of: string[][]) =>
      of
        .map((group) => group.toSorted())
        .toSorted((a, b) => a.join().localeCompare(b.join()));
    for (const ordered of inEveryOrder(events)) {
      for (const cotemporality of ["past", "future"] as const) {
        expect(
          sorted(groupEvents(ordered, cotemporality).map((g) => g.map(label))),
        ).toEqual(sorted(groups));
      }
    }
  };
  const expectOne = (...events: ListedEvent[]) =>
    expectGroups(events, [events.map(label)]);
  const expectApart = (...events: ListedEvent[]) =>
    expectGroups(
      events,
      events.map((e) => [label(e)]),
    );

  describe("by title and days", () => {
    it("should join clubs' events with one name on the same day", () => {
      expectOne(
        event("kenzoku", "Oyama Cup 2026", "2026-10-03"),
        event("ashihara", "Oyama Cup", "2026-10-03", { times: "10:00-18:00" }),
        event("roskilde", "OyamaCup", "2026-10-03", { times: "09:00" }),
      );
    });
    it("should join a day with the days it's in", () => {
      expectOne(
        event("gladsaxe", "Kaizen Danish Open", "2027-01-30/2027-01-31"),
        event("bushi", "Kaizen Danish Open", "2027-01-31", {
          times: "09:00-17:00",
        }),
      );
    });
    it("should keep apart one name on other days, as two clubs' alone", () => {
      expectApart(
        event("kenzoku", "Oyama Cup", "2026-10-03"),
        event("ashihara", "Oyama Cup", "2026-10-04"),
      );
    });
    it("should not count a day an event ends at the start of", () => {
      expectApart(
        event("kenzoku", "Oyama Cup", "2026-10-03/2026-10-04", {
          times: "00:00-00:00",
        }),
        event("ashihara", "Oyama Cup", "2026-10-04"),
      );
    });
    it("should keep apart other names on the same day", () => {
      expectApart(
        event("gladsaxe", "Lion Cup 2026", "2026-09-26"),
        event("bushi", "Shoshinsha Cup 2026", "2026-09-26"),
        event("taifu", "Danish Open 2026", "2026-09-26"),
      );
    });
    it("should join two names through one that has both", () => {
      expectApart(
        event("taifu", "Kaizen Cup", "2027-01-29"),
        event("bushi", "Doryoku Cup", "2027-01-29"),
      );
      expectOne(
        event("taifu", "Kaizen Cup", "2027-01-29"),
        event("gladsaxe", "Kaizen Doryoku Cup", "2027-01-29"),
        event("bosatsu", "Doryoku Cup", "2027-01-29"),
      );
    });
    // One club's two calendars, as another club's is moved to the others' by
    // the rule for a wrong day
    it("should join one club's two names through another club's", () => {
      expectOne(
        event("taifu", "Kaizen Cup", "2027-01-29"),
        event("gladsaxe", "Kaizen Doryoku Cup", "2027-01-29"),
        event("taifu", "Doryoku Cup", "2027-01-29", { calendar: "facebook" }),
      );
    });
    it("should join one calendar's entries for an event", () => {
      expectOne(
        event("gilleleje", "COACH: 8. Shobu Ippon Tournament", "2026-03-07"),
        event("gilleleje", "KÆMPER: 8. Shobu Ippon Tournament", "2026-03-07"),
        event("taifu", "Shobu Ippon Tournament", "2026-03-07"),
      );
    });
  });

  describe("by place", () => {
    it("should keep apart one name in two towns", () => {
      expectApart(
        event("gladsaxe", "Seminar med Tomi", "2026-10-16", {
          location: "Vandtårnsvej 55, 2860 Søborg",
        }),
        event("ashihara", "Seminar med Tomi", "2026-10-16", {
          location: "8800 Viborg",
        }),
      );
    });
    it("should join events when one has no place", () => {
      expectOne(
        event("gladsaxe", "Seminar med Tomi", "2026-10-16", {
          location: "Vandtårnsvej 55, 2860 Søborg",
        }),
        event("ashihara", "Seminar med Tomi", "2026-10-16"),
      );
    });
    it("should keep apart one calendar's two halls", () => {
      expectApart(
        event("roskilde", "Træningssamling", "2026-10-16", {
          location: "Den store sal",
        }),
        event("roskilde", "Træningssamling", "2026-10-16", {
          location: "Kælderen",
        }),
      );
    });
  });

  describe("with a title for only a kind of event", () => {
    it("should join those of one federation", () => {
      expectOne(
        event("kenzoku", "Vinterlejr", "2027-01-29/2027-01-31"),
        event("roskilde", "DKU Vinterlejr 2027", "2027-01-29/2027-01-31"),
      );
    });
    it("should keep apart those of two", () => {
      expectApart(
        event("ashihara", "Sommerlejr", "2025-07-02/2025-07-06"),
        event("gilleleje", "JKS Sommerlejr", "2025-07-02/2025-07-06"),
      );
    });
    it("should not count DGI or DIF, which clubs of every style are in", () => {
      expectApart(
        event("hadsund", "Sommerlejr", "2025-07-03"),
        event("kenzoku", "Sommerlejr", "2025-07-03"),
      );
    });
    it("should keep them apart from another federation's with a name", () => {
      expectApart(
        event("ashihara", "Sommerlejr", "2026-07-02/2026-07-05"),
        event("gladsaxe", "Sommerlejr - Kalundborg", "2026-06-28/2026-07-04"),
      );
    });
    it("should count a federation the title names", () => {
      expectOne(
        event("karatestaevner", "DKU Vinterlejr", "2027-01-29"),
        event("kenzoku", "Vinterlejr", "2027-01-29"),
      );
    });
    it("should join those that start or end together", () => {
      expectOne(
        event("bushi", "JKS SummerCamp 2026", "2026-07-01/2026-07-05"),
        event("gilleleje", "Summer Camp 2026", "2026-07-02/2026-07-05"),
      );
      expectOne(
        event("bushi", "JKS SummerCamp 2026", "2026-07-01/2026-07-05"),
        event("gilleleje", "Summer Camp 2026", "2026-07-01/2026-07-04"),
      );
      expectOne(
        event("kenzoku", "Vinterlejr", "2025-01-24/2025-01-26"),
        event("dku", "DKU Vinterlejr", "2025-01-24", { times: "18:00" }),
      );
    });
    it("should join one day with the days it's in", () => {
      expectOne(
        event("roskilde", "DKU Vinterlejr", "2022-01-28/2022-01-30"),
        event("dku", "Vinterlejr 2022", "2022-01-29", { times: "09:30" }),
      );
    });
    it("should keep apart those that only overlap", () => {
      expectApart(
        event("gladsaxe", "Sommerlejr", "2025-06-29/2025-07-05"),
        event("bushi", "JKS Sommerlejr", "2025-07-02/2025-07-06"),
      );
    });
  });

  describe("by a name two titles share", () => {
    const nash = event(
      "kenzoku",
      "Seminar med Bob Nash, 7. dan",
      "2027-05-21/2027-05-23",
    );
    it("should join those of one federation", () => {
      expectOne(
        nash,
        event("dku", "Bob Nash seminar Rødovre - fra 3. kyu", "2027-05-21"),
      );
    });
    it("should keep apart those of two", () => {
      expectApart(
        nash,
        event("bushi", "Bob Nash seminar Rødovre - fra 3. kyu", "2027-05-21"),
      );
    });
    it("should join a platform's with any club's", () => {
      expectOne(
        event(
          "karatestaevner",
          "Danish Open 2025 - Ashihara Karate",
          "2025-10-25",
        ),
        event("ashihara", "Danish Open Viborg", "2025-10-25"),
      );
    });
    it("should keep apart one calendar's two teams", () => {
      expectApart(
        event("hillerod", "Shotokan Pandaerne", "2026-10-31"),
        event("hillerod", "Shotokan Tigrene", "2026-10-31"),
      );
    });
    it("should join one club's two calendars", () => {
      expectOne(
        event("hillerod", "Shotokan Pandaerne", "2026-10-31"),
        event("hillerod", "Shotokan Tigrene", "2026-10-31", {
          calendar: "facebook",
        }),
      );
    });

    const location = "SG Huset, Ryttervej 70, 5700 Svendborg";
    const knockdown = "Danmarksmesterskaberne i knockdown + Fyn Open";
    const semikontakt =
      "Danmarksmesterskaberne i Knock-Down Karate samt Fyn Open i Semikontakt";
    it("should join those at one address on the same days", () => {
      expectOne(
        event("roskilde", knockdown, "2021-10-09", { location }),
        event("ashihara", semikontakt, "2021-10-09", { location }),
      );
    });
    it("should keep apart those at two addresses in one town", () => {
      expectApart(
        event("roskilde", knockdown, "2021-10-09", { location }),
        event("ashihara", semikontakt, "2021-10-09", {
          location: "Svendborg Idrætscenter, Ryttervej 1, 5700 Svendborg",
        }),
      );
    });
    it("should keep them apart on other days, or without an address", () => {
      expectApart(
        event("roskilde", knockdown, "2021-10-09", { location }),
        event("ashihara", semikontakt, "2021-10-09/2021-10-10", { location }),
      );
      expectApart(
        event("roskilde", knockdown, "2021-10-09", { location: "Svendborg" }),
        event("ashihara", semikontakt, "2021-10-09", { location: "Svendborg" }),
      );
    });
  });

  describe("for championships beyond Denmark", () => {
    it("should join one federation's", () => {
      expectOne(
        event("kenzoku", "EKO EM", "2026-05-09/2026-05-10"),
        event("roskilde", "EM for voksne og U18", "2026-05-09"),
      );
    });
    it("should join an NM by its Danish and its English name", () => {
      expectOne(
        event("setonline", "Nordic Championship", "2025-04-11/2025-04-12", {
          location: "Aalborg Stadionhallen, Harald Jensens Vej",
        }),
        event(
          "gladsaxe",
          "Nordiske mesterskaber i Ålborg",
          "2025-04-11/2025-04-12",
        ),
      );
    });
    it("should join a style's international championships with its VM on the same days", () => {
      expectOne(
        event(
          "setonline",
          "Itosu-ryu International Championships",
          "2022-08-04/2022-08-07",
          {
            location: "Ambolten 2, 6000 Kolding",
          },
        ),
        event(
          "bosatsu",
          "Stilarts Verdensmesterskaberne",
          "2022-08-04/2022-08-07",
          {
            location: "Kolding",
          },
        ),
      );
      expectApart(
        event(
          "setonline",
          "Itosu-ryu International Championships",
          "2022-08-04/2022-08-07",
        ),
        event(
          "bosatsu",
          "Stilarts Verdensmesterskaberne",
          "2022-08-05/2022-08-07",
        ),
      );
    });
    it("should keep apart two federations', and an EM and a VM", () => {
      expectApart(
        event("kenzoku", "EM for voksne og U18", "2026-05-09"),
        event("bs", "EM i Grækenland", "2026-05-09"),
      );
      expectApart(
        event("kenzoku", "EM for voksne og U18", "2026-05-09"),
        event("roskilde", "VM i Tokyo", "2026-05-09"),
      );
    });
  });

  describe("for camps", () => {
    const summerCamp = event(
      "niva",
      "WKB Danish summer camp 2026",
      "2026-09-18/2026-09-20",
      { times: "18:00-14:00" },
    );
    it("should join one federation's on the same days", () => {
      expectOne(
        summerCamp,
        event("bs", "Sommerlejr 2026", "2026-09-18/2026-09-20"),
      );
    });
    it("should not count the day one ends at the start of", () => {
      expectOne(
        summerCamp,
        event("bs", "Sommerlejr 2026", "2026-09-18/2026-09-21", {
          times: "00:00-00:00",
        }),
      );
    });
    it("should join an entry with only its start on the camp's first day", () => {
      expectOne(
        event("ashihara", "DAO sommerlejr - Bosei", "2016-07-07/2016-07-10"),
        event("hadsund", "Sabaki Camp 2016", "2016-07-07", { times: "09:00" }),
      );
      expectApart(
        event("ashihara", "DAO sommerlejr - Bosei", "2016-07-07/2016-07-10"),
        event("hadsund", "Sabaki Camp 2016", "2016-07-08", { times: "09:00" }),
      );
    });
    it("should keep them apart on other days, or of two federations", () => {
      expectApart(
        summerCamp,
        event("bs", "Sommerlejr 2026", "2026-09-18/2026-09-19"),
      );
      expectApart(
        summerCamp,
        event("bushi", "Sommerlejr 2026", "2026-09-18/2026-09-20"),
      );
    });
    it("should keep apart camps of a day, and one club's two", () => {
      expectApart(
        event("bs", "Sommerlejr 2026", "2026-09-18"),
        event("niva", "WKB Danish training camp", "2026-09-18"),
      );
      expectApart(
        event("bs", "Sommerlejr 2026", "2026-09-18/2026-09-20"),
        event("bs", "WKB Danish training camp", "2026-09-18/2026-09-20"),
      );
    });
    it("should keep the children's apart", () => {
      expectApart(
        event("roskilde", "DKU Børne- og juniorlejr", "2026-09-12/2026-09-13"),
        event("kenzoku", "Sort- & brunbæltelejr", "2026-09-12/2026-09-13"),
      );
    });
  });

  describe("for seminars", () => {
    it("should join one federation's on the same days, named by its kind", () => {
      expectOne(
        event("bushi", "JKS Kata-Weekend 2026", "2026-01-23/2026-01-25"),
        event(
          "horsholm",
          "Kata weekend med Sensei Yamaguchi, 7. dan JKS HQ",
          "2026-01-23/2026-01-25",
        ),
      );
      expectOne(
        event("bushi", "JKS Kata Seminar", "2026-04-11/2026-04-12"),
        event(
          "gilleleje",
          "JKS Åben Kata weekend m. Sensei Arimoto 5.Dan JKS",
          "2026-04-11/2026-04-12",
        ),
      );
    });
    it("should read fighting as kumite, in a word with its kind", () => {
      expectOne(
        event("dku", "Fighting Seminar 2022", "2022-03-05", { times: "09:00" }),
        event("roskilde", "Kampseminar", "2022-03-05/2022-03-06"),
      );
      expectApart(
        event("dku", "Fighting Seminar 2022", "2022-03-05", { times: "09:00" }),
        event("roskilde", "Kataseminar", "2022-03-05/2022-03-06"),
      );
    });
    it("should keep apart those of a day, and of other things", () => {
      expectApart(
        event("bushi", "JKS Kata Seminar", "2026-04-11"),
        event("horsholm", "Kata seminar med Sensei Arimoto", "2026-04-11"),
      );
      expectApart(
        event("bushi", "JKS Kumite Seminar", "2026-04-11/2026-04-12"),
        event("horsholm", "Kata weekend med Sensei X", "2026-04-11/2026-04-12"),
      );
    });
  });

  describe("with an entry for two events", () => {
    const both = event(
      "dku",
      "Oyama Cup og Danmarksmesterskaberne/Fyn Open 2021",
      "2021-10-09",
      { times: "08:00" },
    );
    const cup = event("roskilde", "Oyama Cup", "2021-10-09");
    const championship = event(
      "roskilde",
      "Danmarksmesterskaberne i knockdown + Fyn Open",
      "2021-10-09",
    );
    it("should list it with each, and keep them apart", () => {
      expectGroups(
        [both, cup, championship, event("ashihara", "Oyama Cup", "2021-10-09")],
        [
          [
            "ashihara: Oyama Cup",
            "dku: Oyama Cup og Danmarksmesterskaberne/Fyn Open 2021",
            "roskilde: Oyama Cup",
          ],
          [
            "dku: Oyama Cup og Danmarksmesterskaberne/Fyn Open 2021",
            "roskilde: Danmarksmesterskaberne i knockdown + Fyn Open",
          ],
        ],
      );
    });
    it("should be one of an event whose name is in two parts", () => {
      expectOne(
        event("dku", "Danmarksmesterskaberne og Fyn Open", "2027-03-20"),
        event("roskilde", "Danmarksmesterskaberne/Fyn Open", "2027-03-20"),
        event("kenzoku", "Danmarksmesterskaberne og Fyn Open", "2027-03-20"),
      );
    });
    it("should be one of an event one calendar has once for each day", () => {
      expectOne(
        event("gladsaxe", "Gladsaxe Karate Cup", "2026-05-30/2026-05-31"),
        event(
          "setonline",
          "Gladsaxe Karate Cup 2026 - Day 1 - Minimum age 14",
          "2026-05-30",
        ),
        event(
          "setonline",
          "Gladsaxe Karate Cup 2026 - Day 2 - Age 7-13",
          "2026-05-31",
        ),
      );
    });
    it("should join events only other calendars have as two", () => {
      expectOne(
        both,
        cup,
        event(
          "kenzoku",
          "Danmarksmesterskaberne i knockdown + Fyn Open",
          "2021-10-09",
        ),
      );
    });
  });

  describe("with a club's event on the wrong day", () => {
    const tournament = [
      event("taifu", "9. Shobu Ippon Tournament", "2027-03-06"),
      event("gilleleje", "9 Shobu Ippon Tournament", "2027-03-06"),
    ];
    const offDay = (
      day: string,
      title = "9. Shobu Ippon Tournament, Hørsholm",
      options?: Parameters<typeof event>[3],
    ) => event("horsholm", title, day, options);
    const expectKeptOut = (lone: ListedEvent, others = tournament) =>
      expectGroups([lone, ...others], [[label(lone)], others.map(label)]);

    it("should join the event two other clubs have within a week", () => {
      expectOne(offDay("2027-03-01"), ...tournament);
      expectOne(offDay("2027-03-12"), ...tournament);
    });
    it("should show the others' day", () => {
      for (const day of ["2027-03-01", "2027-03-12", "2027-03-11/2027-03-12"]) {
        for (const cotemporality of ["past", "future"] as const) {
          const [group] = groupEvents(
            [offDay(day), ...tournament],
            cotemporality,
          );
          expect(group.at(-1)!.sourceId).toBe("horsholm");
        }
      }
    });
    it("should keep out one more than a week away", () => {
      expectKeptOut(offDay("2027-02-20"));
      expectKeptOut(offDay("2027-03-15"));
    });
    it("should need two other clubs", () => {
      expectApart(offDay("2027-03-01"), tournament[0]);
      expectGroups(
        [
          offDay("2027-03-01"),
          tournament[0],
          event("taifu", "9. Shobu Ippon Tournament", "2027-03-06", {
            calendar: "facebook",
          }),
        ],
        [
          ["horsholm: 9. Shobu Ippon Tournament, Hørsholm"],
          [
            "taifu: 9. Shobu Ippon Tournament",
            "taifu: 9. Shobu Ippon Tournament",
          ],
        ],
      );
    });
    it("should keep out one whose club has the event already", () => {
      expectKeptOut(offDay("2027-03-01"), [
        ...tournament,
        event("horsholm", "Shobu Ippon Tournament", "2027-03-06"),
      ]);
    });
    it("should keep out one with only a kind of event in common", () => {
      expectKeptOut(
        event("gladsaxe", "Sommerlejr", "2027-06-28"),
        ["bushi", "taifu"].map((club) =>
          event(club, "Sommerlejr", "2027-07-03"),
        ),
      );
      expectKeptOut(
        event("ashihara", "Dangraduering", "2027-06-13"),
        ["bushi", "taifu"].map((club) =>
          event(club, "Dangraduering", "2027-06-19"),
        ),
      );
      expectKeptOut(
        event("horsholm", "Wado Danmarksmesterskaberne", "2027-11-01"),
        ["bushi", "taifu"].map((club) =>
          event(club, "Danmarksmesterskaberne", "2027-11-06"),
        ),
      );
    });
    it("should keep out one with another name", () => {
      expectKeptOut(
        event("gladsaxe", "Nordic Championships 2019", "2019-11-22"),
        ["ashihara", "taifu"].map((club) =>
          event(club, "Nordic Open", "2019-11-23"),
        ),
      );
    });
    it("should keep out one in another town", () => {
      expectKeptOut(
        offDay("2027-03-01", undefined, { location: "8800 Viborg" }),
        tournament.map((e) => ({ ...e, location: "2970 Hørsholm" })),
      );
    });
    it("should join the nearest of two", () => {
      const before = ["taifu", "gilleleje"].map((club) =>
        event(club, "Shobu Ippon Tournament", "2027-02-27"),
      );
      const after = ["bushi", "gladsaxe"].map((club) =>
        event(club, "Shobu Ippon Tournament", "2027-03-07"),
      );
      const lone = offDay("2027-03-02", "Shobu Ippon Tournament");
      expectGroups(
        [...before, ...after, lone],
        [[...before, lone].map(label), after.map(label)],
      );
    });
  });

  describe("in order", () => {
    const starts = (cotemporality: "past" | "future") =>
      groupEvents(
        [
          event("bs", "BS Cup", "2026-04-11"),
          event("bs", "Nytårskarate", "2026-12-31"),
          event("bs", "Kids Camp", "2026-05-30"),
        ],
        cotemporality,
      ).map(([e]) => e.title);
    it("should have the next event first, or the latest past one", () => {
      expect(starts("future")).toEqual(["BS Cup", "Kids Camp", "Nytårskarate"]);
      expect(starts("past")).toEqual(["Nytårskarate", "Kids Camp", "BS Cup"]);
    });

    // A group's first event is the one whose time is shown
    const order = (events: ListedEvent[], cotemporality: "past" | "future") =>
      inEveryOrder(events).map((ordered) =>
        groupEvents(ordered, cotemporality).map((g) =>
          g.map((e) => e.sourceId).join(" "),
        ),
      );
    it("should have a group's events over most days first", () => {
      for (const ordered of order(
        [
          event("gladsaxe", "Kaizen Danish Open", "2027-01-31"),
          event("bushi", "Kaizen Danish Open", "2027-01-30/2027-01-31"),
          event("taifu", "Kaizen Danish Open", "2027-01-29/2027-01-31"),
        ],
        "future",
      )) {
        expect(ordered).toEqual(["taifu bushi gladsaxe"]);
      }
    });
    it("should have those with the shortest time of as many days first", () => {
      for (const ordered of order(
        [
          event("gladsaxe", "Oyama Cup", "2026-10-03"),
          event("bushi", "Oyama Cup", "2026-10-03", { times: "09:00-17:00" }),
          event("taifu", "Oyama Cup", "2026-10-03", { times: "10:00-16:00" }),
        ],
        "future",
      )) {
        expect(ordered).toEqual(["taifu bushi gladsaxe"]);
      }
    });
    it("should then have the earliest first, or the latest past one", () => {
      const events = [
        event("bushi", "Oyama Cup", "2026-10-03", { times: "09:00-15:00" }),
        event("taifu", "Oyama Cup", "2026-10-03", { times: "10:00-16:00" }),
      ];
      for (const ordered of order(events, "future")) {
        expect(ordered).toEqual(["bushi taifu"]);
      }
      for (const ordered of order(events, "past")) {
        expect(ordered).toEqual(["taifu bushi"]);
      }
    });
    it("should put one without an end last", () => {
      for (const ordered of order(
        [
          event("bushi", "Oyama Cup", "2026-10-03", { times: "09:00" }),
          event("taifu", "Oyama Cup", "2026-10-03"),
        ],
        "future",
      )) {
        expect(ordered).toEqual(["taifu bushi"]);
      }
    });
  });

  it("should leave the events it's given as they were", () => {
    const events = [
      event("taifu", "Oyama Cup", "2026-10-03"),
      event("bushi", "BS Cup", "2026-04-11"),
      event("gladsaxe", "Oyama Cup", "2026-10-03"),
    ];
    const before = structuredClone(events);
    groupEvents(events, "future");
    expect(events).toEqual(before);
    expect(groupEvents([], "future")).toEqual([]);
  });
});

describe("groupLocations", () => {
  const places = (...locations: string[]) =>
    groupLocations(locations.map((location) => ({ location }))).map((group) =>
      group.map((item) => item.location),
    );
  it("should join places through a fuller address of both", () => {
    expect(places("Ambolten 2", "Kolding", "Ambolten 2 6000 Kolding")).toEqual([
      ["Ambolten 2", "Kolding", "Ambolten 2 6000 Kolding"],
    ]);
  });
  it("should keep apart places nothing joins", () => {
    expect(places("Ambolten 2", "Kolding")).toEqual([
      ["Ambolten 2"],
      ["Kolding"],
    ]);
  });
  it("should leave out items without a location", () => {
    expect(
      groupLocations([{ location: "Kolding" }, { location: undefined }]),
    ).toEqual([[{ location: "Kolding" }]]);
  });
});

describe("canBeSamePlace", () => {
  const event = (sourceCalendarUrl: string, location?: string) => ({
    sourceCalendarUrl,
    location,
  });
  const roskildeWebsite = "https://roskildekarateklub.dk/events";
  const roskildeFacebook =
    "https://www.facebook.com/profile.php?id=100063654665814&sk=events";
  it("should take calendars' unlike names of a place as one place", () => {
    expect(
      canBeSamePlace(
        event("https://www.taifu.dk/", "Store dojo"),
        event(
          "https://xn--karatestvner-edb.dk/",
          "Taifu, Industrivej 19b, 3300 Frederiksværk",
        ),
      ),
    ).toBe(true);
    expect(
      canBeSamePlace(
        event("https://sportskarate.dk/cms/Activity.aspx", "Gladsaxe"),
        event(
          "https://www.sportdata.org/karate/set-online/calendar_main.php",
          "Vandtårnsvej 55, 2860 Søborg",
        ),
      ),
    ).toBe(true);
  });
  it("should take one source's calendars' unlike names of a place as one place", () => {
    expect(
      canBeSamePlace(
        event(roskildeWebsite, "Den store sal"),
        event(roskildeFacebook, "Roskilde Karate Klub"),
      ),
    ).toBe(true);
  });
  it("should take places with one postcode as one place", () => {
    expect(
      canBeSamePlace(
        event(
          "https://www.ashihara-sonderborg.dk/",
          "Tuborgvej 185, 2400 København",
        ),
        event("https://www.amagerkarateskole.dk/", "tuborgvej 185,2400 kbh nv"),
      ),
    ).toBe(true);
  });
  it("should take places with one address and a postcode mistyped as one place", () => {
    expect(
      canBeSamePlace(
        event(
          "https://www.kyokushinkai.dk/",
          "Måløv Ny Hal, Måløv hovedgade, 2760 Måløv",
        ),
        event(
          "https://www.karate.dk/",
          "Måløv Ny Hal, Måløv Hovedgade, 2720 Måløv",
        ),
      ),
    ).toBe(true);
  });
  it("should keep apart places with other postcodes", () => {
    expect(
      canBeSamePlace(
        event(
          "https://bskarate.dk/events/",
          "marienlyst alle 3, 3000 helsingør",
        ),
        event(
          "https://www.ashihara-sonderborg.dk/",
          "Hald Ege Idrætscenter, Birgittelystvej 2, 8800 Viborg",
        ),
      ),
    ).toBe(false);
  });
  it("should keep apart one calendar's unlike places", () => {
    expect(
      canBeSamePlace(
        event(roskildeWebsite, "Den store sal"),
        event(roskildeWebsite, "Den lille sal"),
      ),
    ).toBe(false);
    expect(
      canBeSamePlace(
        event(roskildeWebsite, "Den store sal"),
        event(roskildeWebsite, "Den store sal"),
      ),
    ).toBe(true);
  });
});

describe("withoutPageTagline", () => {
  it.each([
    // A Facebook page's name with the club's tagline after it
    [
      "Gentofte Shotokan Karate-Do Kai - Karate for hele familien, Charlottenlund",
      "Gentofte Shotokan Karate-Do Kai",
      "Gentofte Shotokan Karate-Do Kai, Charlottenlund",
    ],
    // Another club's name with a dash stays as it is
    [
      "Budokan - Solrød, Tingsryds Alle 27",
      "Gentofte Shotokan Karate-Do Kai",
      "Budokan - Solrød, Tingsryds Alle 27",
    ],
    [
      "Gentofte Shotokan Karate-Do Kai, Charlottenlund",
      "Gentofte Shotokan Karate-Do Kai",
      "Gentofte Shotokan Karate-Do Kai, Charlottenlund",
    ],
  ])("%s at %s is %s", (location, name, tidied) => {
    expect(withoutPageTagline(location, name)).toBe(tidied);
  });
});

describe("withoutRepeatedPlaceParts", () => {
  it.each([
    // A Facebook place typed with its town twice
    [
      "Ordruphallen, Ejgårdsvej 11, 2920 Charlottenlund, 2920 Charlottenlund",
      "Ordruphallen, Ejgårdsvej 11, 2920 Charlottenlund",
    ],
    // A Tribe Events venue whose address has its postcode and town already
    [
      "Roskilde Karate Klub, Præstemarksvænge 10 C, 4000 Roskilde, 4000",
      "Roskilde Karate Klub, Præstemarksvænge 10 C, 4000 Roskilde",
    ],
    [
      "Hørsholm Karate Klub, Gl. Byvej 10, Hørsholm, Hørsholm, 2970",
      "Hørsholm Karate Klub, Gl. Byvej 10, 2970 Hørsholm",
    ],
    // A town and its postcode as two parts, either way round
    [
      "Holbæk Sportsby, Sports Allé 1, Holbæk, 4300",
      "Holbæk Sportsby, Sports Allé 1, 4300 Holbæk",
    ],
    [
      "TK Ungdomsgård, Tuborgvej 185, 2400, København NV",
      "TK Ungdomsgård, Tuborgvej 185, 2400 København NV",
    ],
    // …and set off from the street
    ["Ambolten 2 6000 Kolding", "Ambolten 2, 6000 Kolding"],
    [
      "Møllehøjhallen Bruunshåbvej 25B 8800 Viborg",
      "Møllehøjhallen Bruunshåbvej 25B, 8800 Viborg",
    ],
    ["Viborg, 8800 Viborg", "8800 Viborg"],
    ["Kolding, Fynsvej 47, Kolding", "Fynsvej 47, Kolding"],
    // Places to come, and a map's link
    ["-", ""],
    ["TBA", ""],
    ["tbd", ""],
    ["Randers Karateskole, tilgår", "Randers Karateskole"],
    ["Mere information følger", ""],
    ["https://maps.apple/p/1W1a80t1uBUUX-", ""],
    [
      "Dojo Stara Wieś, 97-570 Przedbórz,, Przedbórz, Poland",
      "Dojo Stara Wieś, 97-570 Przedbórz, Poland",
    ],
  ])("%s is %s", (location, tidied) => {
    expect(withoutRepeatedPlaceParts(location)).toBe(tidied);
  });
  it.each([
    "Holbæk Sportsby, Sports Allé 1, 4300 Holbæk",
    "Kasernevej 7, Randers, Randers C",
    "Svendborg Karateskole Kyokushinkai, Østre Havnevej 35, 2. sal, 5700 Svendborg",
  ])("keeps %s", (location) => {
    expect(withoutRepeatedPlaceParts(location)).toBe(location);
  });
});

describe("withoutOwnDate", () => {
  const day = (date: string) => new TZDate(date, "Europe/Copenhagen");
  it.each([
    // BS Karate's, with the day first
    [
      "Lørdag 9/5: EM i Grækenland",
      "2026-05-09",
      "2026-05-10",
      "EM i Grækenland",
    ],
    ["Lørdag d. 11/4: BS Cup", "2026-04-11", "2026-04-12", "BS Cup"],
    [
      "Søndag 12/4: Seminar med Angel Alvado, 7. dan",
      "2026-04-12T10:00",
      "2026-04-12T14:00",
      "Seminar med Angel Alvado, 7. dan",
    ],
    [
      "Lørdag-søndag d. 6 - 7 juni: Shin Go Ryu lejr",
      "2026-06-06",
      "2026-06-07T23:59:59",
      "Shin Go Ryu lejr",
    ],
    [
      "Lørdag-søndag 30 - 31. maj: Kids Camp",
      "2026-05-30T09:00",
      "2026-05-31T14:00",
      "Kids Camp",
    ],
    // An all-day event a day later than its title has it
    ["30/1 - 1/2: Lejr i Nyborg", "2026-01-31", "2026-02-02", "Lejr i Nyborg"],
    [
      "Uge 7 - søndag 15/2: Ingen træning",
      "2026-02-15",
      "2026-02-16",
      "Ingen træning",
    ],
    // The day last, maybe with its year and time
    [
      "DKU Kumite samling fre. 30. jan. 2026 kl. 18-20.",
      "2026-01-30T18:00",
      undefined,
      "DKU Kumite samling",
    ],
    [
      "Klub Kumite mandag 18. dec. kl. 17-19",
      "2023-12-18T17:00",
      undefined,
      "Klub Kumite",
    ],
    [
      "Tonny P. fra Allerød underviser Dan holdet onsdag 27/5 17:15-18:30",
      "2026-05-27T17:15",
      "2026-05-27T18:30",
      "Tonny P. fra Allerød underviser Dan holdet",
    ],
    ["Coach Cup 26. oktober 2024", "2024-10-26", undefined, "Coach Cup"],
    [
      "Vinterlejr 25. - 27. januar 2019",
      "2019-01-25T18:00",
      "2019-01-27T14:00",
      "Vinterlejr",
    ],
    [
      "SportskarateCamp 28-30. August 2015",
      "2015-08-28",
      "2015-08-30",
      "SportskarateCamp",
    ],
    ["Juniorsamling 26/5-2019", "2019-05-26", undefined, "Juniorsamling"],
    [
      "Seminar og EM i Irland 27/6 - 1/7-24",
      "2024-06-27",
      "2024-07-01",
      "Seminar og EM i Irland",
    ],
    [
      "Sort- og brunbælteseminar lørdag den 19. September",
      "2020-09-19",
      undefined,
      "Sort- og brunbælteseminar",
    ],
    [
      "Oyama Cup - lørdag d. 6.oktober  2018",
      "2018-10-06",
      undefined,
      "Oyama Cup",
    ],
    // A title cut short in its year
    [
      "Kampseminar lørdag d. 7. og søndag d. 8. april 201",
      "2018-04-07",
      "2018-04-08",
      "Kampseminar",
    ],
    [
      "3. oktober 2020, Oyama-Cup, kids og juniorer.",
      "2020-10-03",
      undefined,
      "Oyama-Cup, kids og juniorer.",
    ],
  ])("%s on %s is %s", (title, start, end, tidied) => {
    expect(withoutOwnDate(title, day(start), end ? day(end) : undefined)).toBe(
      tidied,
    );
  });
  it.each([
    // A date that isn't the event's own: the title or the calendar is wrong,
    // and the title shows which
    ["Lørdag d. 9. maj: Roskilde Cup", "2026-02-05T08:00", "2026-02-05T17:00"],
    [
      "Mandag d. 15/6: Graduering til og med 3. kyu",
      "2026-05-25T18:00",
      "2026-05-25T22:00",
    ],
    ["Coach Cup 26. oktober 2023", "2024-10-26", undefined],
    // Numbers that aren't dates
    ["1. & 2. DAN Kollegie", "2027-01-16T11:30", "2027-01-16T15:30"],
    ["9 Shobu Ippon Tournament", "2027-03-06", undefined],
    ["50 Man Kumite", "2026-08-14T17:00", undefined],
    ["Seminar 1. juniorhold", "2026-06-01", undefined],
    ["Karateskolen uge 27 for børn og unge", "2018-07-02", undefined],
    // A weekday without a date
    ["Bilfri Søndag", "2026-09-20", undefined],
    // Days run into the name, which taking the last of them would cut
    ["Dansk Gasshuku14-15 november 2015", "2015-11-14", "2015-11-15"],
  ])("keeps %s on %s", (title, start, end) => {
    expect(withoutOwnDate(title, day(start), end ? day(end) : undefined)).toBe(
      title,
    );
  });
});

describe("parseFacebookEvents", () => {
  const danishDateTime = (date: Date) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Copenhagen",
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  const summarise = (name: string) =>
    parseFacebookEvents(fixture(name)).map((e) => [
      danishDateTime(e.start),
      e.end && danishDateTime(e.end),
      e.title,
      e.location,
      e.url,
    ]);
  it("should read a page's upcoming events, to the last of their days", () => {
    expect(summarise("facebook.com-dansk-karate-union-upcoming.html")).toEqual([
      [
        "2027-01-29 19:00",
        "2027-01-31 23:59",
        "DKU Vinterlejr 2027",
        "Spisesalen Kalundborg Vandrerhjem",
        "https://www.facebook.com/events/1142357394964367/",
      ],
      [
        "2027-01-29 19:00",
        "2027-01-31 23:59",
        "DKU Vinterlejr 2027",
        "MOVE Eco Health Hotel (Kalundborg Vandrehjem)",
        "https://www.facebook.com/events/1449875587292177/",
      ],
    ]);
  });
  it("should leave the end out of an event of one day", () => {
    expect(
      summarise("facebook.com-roskilde-karate-klub-upcoming.html"),
    ).toEqual([
      [
        "2027-01-02 09:00",
        undefined,
        "Kagami Biraki",
        "Roskilde Karate Klub",
        "https://www.facebook.com/events/963788749339323/",
      ],
      [
        "2027-01-15 16:00",
        undefined,
        "Åben rengøringsdojo",
        "Roskilde Karate Klub",
        "https://www.facebook.com/events/1823881218606075/",
      ],
      [
        "2027-04-24 10:00",
        undefined,
        "SAVE THE DATE - Roskilde Cup 2027",
        "Østervangsskolen, Roskilde",
        "https://www.facebook.com/events/1084169311147286/",
      ],
    ]);
  });
  it("should read the past events the page shows", () => {
    const events = summarise("facebook.com-dansk-karate-union-past.html");
    expect(events).toHaveLength(8);
    expect(events[0]).toEqual([
      "2026-11-07 09:00",
      undefined,
      "DM i Kata 2026",
      "Roskilde Karate Klub",
      "https://www.facebook.com/events/1857253255656829/",
    ]);
    expect(events[5][3]).toBe("Ryttergårdsvej 140, 3520 Farum, Danmark");
  });
  it("should read the events loaded on scrolling to the bottom", () => {
    const events = summarise("facebook.com-dansk-karate-union-past-more.json");
    expect(events).toHaveLength(10);
    expect(events[0]).toEqual([
      "2026-04-19 12:00",
      undefined,
      "DKU Kampsamling",
      "Grøndal MultiCenter - Sport & Fritid, København NV",
      "https://www.facebook.com/events/2463626937430069/",
    ]);
  });
});

describe("facebookNextPage", () => {
  it("should find where a page's list of events goes on", () => {
    expect(
      facebookNextPage(fixture("facebook.com-dansk-karate-union-past.html")),
    ).toEqual({
      id: "YXBwX2NvbGxlY3Rpb246cGZiaWQwYUwxWURtUDVqWkhTY2Y2ZWR1bzd6S01rRW9QcVlHOHV0VWhvemdNcWlrWUgzdVpXUzloUzlUcEQ4M1Ezb3UzWmQ1eVRHOEpjdU01TDVwSzVmQzVDUzZza3ZGVFVNZGw=",
      cursor:
        "AQHTgBW1xOioFzvwUM3Hr8XHYgzeYThHXPwS7OI88cTYgUT9D3LdaobbjdEEYayeei9ORk-kHgVmuDs81tZPvYRu0g",
    });
    expect(
      facebookNextPage(
        fixture("facebook.com-dansk-karate-union-past-more.json"),
      ),
    ).toEqual({
      id: "YXBwX2NvbGxlY3Rpb246cGZiaWQwYUwxWURtUDVqWkhTY2Y2ZWR1bzd6S01rRW9QcVlHOHV0VWhvemdNcWlrWUgzdVpXUzloUzlUcEQ4M1Ezb3UzWmQ1eVRHOEpjdU01TDVwSzVmQzVDUzZza3ZGVFVNZGw=",
      cursor:
        "AQHTqQh6dbZA9wjPJkRgXQYIceclt8rSEe1b1oY4t_eyAS-tIpjZ_aR5qSxRJQQ5uL0WsmzQlN8oFKXyJUa5qP0R-A",
    });
  });
  it("should find nothing more at the end of the list", () => {
    expect(
      facebookNextPage(
        fixture("facebook.com-roskilde-karate-klub-upcoming.html"),
      ),
    ).toBeUndefined();
  });
});

describe("tidyTitle", () => {
  it.each([
    ["DAO Graduering", "Dangraduering"],
    ["DAO graduering Randers", "Dangraduering Randers"],
    ["DAN graduering", "Dangraduering"],
    ["1 & 3 Dan graduering", "1 & 3 Dangraduering"],
    ["Dan-graduering - dag 1", "Dangraduering - dag 1"],
    ["Sortbælte/Dan graduering", "Sortbælte/Dangraduering"],
    ["Sortbæltegradueringen", "Dangraduering"],
  ])("should call a dan grading one: %s", (title, tidied) => {
    expect(tidyTitle(title)).toBe(tidied);
  });
  it.each([
    "SHODAN graduering",
    "Junior Shodan graduering",
    "Sandan-graduering",
  ])("should leave the name of a dan grade whole: %s", (title) => {
    expect(tidyTitle(title)).toBe(title);
  });
  it.each([
    ["DM", "Danmarksmesterskaberne"],
    ["DM i Kata 2026", "Danmarksmesterskaberne i Kata 2026"],
    ["SKIF DM 2025", "SKIF Danmarksmesterskaberne 2025"],
    ["DM/Fyn Open", "Danmarksmesterskaberne/Fyn Open"],
    ["DM-IOGKF", "Danmarksmesterskaberne-IOGKF"],
    ["DANMARKSMESTERSKABERNE 2026", "Danmarksmesterskaberne 2026"],
  ])("should write out the Danish championships: %s", (title, tidied) => {
    expect(tidyTitle(title)).toBe(tidied);
  });
  it.each([
    "EM",
    "VM i Tokyo",
    "NM 2021 - Stavanger, Norge",
    "BDM Cup",
    "DMU Cup",
  ])(
    "should not take other letters for the Danish championships: %s",
    (title) => {
      expect(tidyTitle(title)).toBe(title);
    },
  );
  it.each([
    ["DKU SB lejr", "DKU Sort- og brunbæltelejr"],
    ["DKU SB-lejr", "DKU Sort- og brunbæltelejr"],
    ["DKU BJ lejr", "DKU Børne- og juniorlejr"],
    ["DKU BJ-lejr", "DKU Børne- og juniorlejr"],
  ])("should write out the union's camps: %s", (title, tidied) => {
    expect(tidyTitle(title)).toBe(tidied);
  });
  it.each([
    ["DrageCup - Holbæk", "DrageCup"],
    ["SAVE THE DATE - Roskilde Cup 2027", "Roskilde Cup 2027"],
    [
      "NB! Kopi af: Nytårtræning med Bura Sensei",
      "Nytårtræning med Bura Sensei",
    ],
    ["– Familiedag afholdes", "Familiedag afholdes"],
    [" Wado Kai Seminar ", "Wado Kai Seminar"],
    ["Dansk Gasshuku - 1 dag (420 kr.)", "Dansk Gasshuku - 1 dag"],
    ["Shotokan-cup 2026 (mere info kommer)", "Shotokan-cup 2026"],
    ["DAO - Dommerkursus (kl. 10.00)", "DAO - Dommerkursus"],
    ["Prøv en idræt kl 10-12.30", "Prøv en idræt"],
    ["FORLØBIG dato for Sommeraktivitet", "Sommeraktivitet"],
    ["Sommerlejr (foreløbig dato)", "Sommerlejr"],
  ])("should drop what isn't the event's name: %s", (title, tidied) => {
    expect(tidyTitle(title)).toBe(tidied);
  });
  it("should use plain characters", () => {
    expect(tidyTitle("karate-kobudo &amp; budo &amp; cup")).toBe(
      "karate-kobudo & budo & cup",
    );
    expect(tidyTitle("Børne Gasshuku – Efterår – 2027")).toBe(
      "Børne Gasshuku - Efterår - 2027",
    );
  });
});

describe("isForListing", () => {
  const listed = (titles: string[]) =>
    titles.filter((title) => isForListing({ title }));

  // Nearly every title here is caught by one rule alone, so that each rule
  // has a title to show it's needed
  it.each<[string, string[]]>([
    [
      "trainings",
      [
        "Træning øvede",
        "Shihankai træning",
        "Dangradueringstræning med Sensei",
        "Gæsteinstruktør - Lucho Sensei",
        "Åben Dojo",
        "Kata dag for børneholdene",
        "Talentcenter Øst - Kata",
        "TC Vest - Ålborg",
        "LH og TC samling Helsinge",
        "Landsholdssamling i Bushi",
        "Landholdssamling (alle) - med optagelse",
        "Landsholdsamling forud for NM",
        "Senior Precamp EM",
        "Dansk Karate Forbund - Træner 2B",
        "Kata Landshold",
        "Landshold kumite",
        "Skif C-licens",
        "B-licenskursus",
        "SKIF GF",
        "NYT STÆVNEHOLD! - GRATIS FOR MEDLEMMER",
        "Kobudo (bemærk ændret tidspunkt)",
        "Kobudo - bemærk ændret tidspunkt",
        "Kata",
        "Voksenfest",
        "Dansk karateforbund - Træner 1",
        "Dansk karateforbund - Assistenttræner",
        "Aspirantsamling",
        "Instruktør samling",
        "Randori",
        "Udviklingsgruppe",
        "Kagami Biraki",
        "Konditest jul 2013",
        "Fysisk test Elite 1+2",
        "Yoga i Nymosehave",
        "Kettlebell",
        "Kettelbell",
        "Jujitsu",
        "Kihon",
      ],
    ],
    [
      "classes",
      [
        "Børn, begyndere",
        "Begynder børn",
        "Voksen øvede",
        "Hold junior øvede",
        "Let øvede voksne",
        "Elite - Hold 1 (lige uge)",
        "Voksne (alle grader)",
        "Børn (Hvid/blå bælter)",
        "Børn/unge",
        "Mini Karate",
        "Mini_karate 2",
        "Minikarate",
        "MiniKarate - kom og være med på vores sjoveste hold",
        "Mikro Karate",
        "Lynhold",
        "Mikor Karate",
        "Miniput karate",
        "Trille-trolde",
        "Lørdags kamphold",
        "Kidzz (6-7 år)",
        "Vægtklubben starter",
        "Ungdomshold/voksenhold",
        "Børnehold (fra 7 år)",
        "Børne/ungdomshold (begyndere/øvede)",
        "Børne- og ungdomshold",
        "Greve Karates voksenhold",
        "Begynder bør",
      ],
    ],
    [
      "recruiting for classes",
      [
        "Prøvetimer",
        "Nye medlemmer optages i August 2018",
        "Vi starter nye hold",
        "Nyt introhold for børn",
        "Nyt hold på ungdomsskolen",
        "Begynderhold",
        "Vi optager nye elever",
        "Åbent for nye elever PÅ ALLE HOLD",
        "Byder nye elever velkommen",
        "Modtager ny medlemmer",
        "START TIL KARATE !",
        "Opstart alle hold",
        "Sæsonstart, børn",
        "Sæson start",
        "Forårssæsonen begynder",
        "Informationsaften",
      ],
    ],
    [
      "gradings below dan",
      [
        "Graduering for børn",
        "Kyu graduering",
        "KYU graduerin",
        "Grrauering PANTER holdet",
        "Gradiering juni",
        "Forgarduering kodomo (Børneholdet)",
        "Gradering",
        "Junior Dangraduering",
        "Junior Shodan graduering",
        "Prøve-Dangraduering",
        "Dangradueringsindstilling",
        "Dangradueringinstilling",
        "Dangradueringsudtagelse Viborg",
      ],
    ],
    [
      "meetings",
      [
        "Generalforsamling 2026",
        "General forsamling",
        "Bestyrelsesmødet",
        "Bestyrelsemødet",
        "Instruktørmøder",
        "Assistentmøder",
        "Chefinstruktørmøder",
        "Fællesmødet",
        "Møde i DGI byen",
        "Bestyrelsen",
        "Administration",
        "Ungeråd",
      ],
    ],
    [
      "courses for the club's own",
      [
        "Førstehjælpskursus for instruktører",
        "Website seminar i Århus",
        "Trænerweekend",
        "GKK Instruktør teambuilding dag",
      ],
    ],
    [
      "chores",
      [
        "Arbejdsweekend med køkkenbyggeri i RKK",
        "Forårs rengøring",
        "Vedligeholdelsesdag",
        "Maledag",
        "GKK flytteweekend nr.1",
        "Flyttedag",
        "OPSÆTNING - Asai Cup",
        "KÆMPER/COACH - Asai Cup",
        "Frivillige til trekampstævne",
        "Hjælpe til ved stævnet",
        "Køre fra kbh til lund",
        "Bus til stævnet",
        "Hjælp med stander til Aarhus Festuge",
        "Renovering af klublokaler",
        "Oprydning i klubben",
        "Osōji 2026 - klargøring af klubbens lokaler til det nye år",
        "OPSTILLING Shoshincha Cuup",
      ],
    ],
    [
      "cancelled demonstrations and practice for them",
      [
        "Træning AFLYST pga. Opvisninger SE HER",
        "AFLYST: Åbent hus",
        "Opvisningstræning",
        "for tilmeldte: klargøring til opvisning",
      ],
    ],
    [
      "holidays",
      [
        "Sommerferie",
        "Kr. Himmelfart",
        "Store Bededag",
        "Grundlovsdag",
        "1. Maj",
        "Fridag",
        "2. Pinsedag",
        "Pinse",
        "Påske",
        "2. Påskedag",
        "Palmesøndag",
        "Skærtorsdag",
        "Langfredag",
        "Helligdag",
        "Juleaften",
        "2. Juledag",
        "Nytårsaften",
        "Nytårsdag",
        "Skt. Hans Aften",
        "Skole fridag",
        "SKIFT TIL SOMMERTID",
      ],
    ],
    [
      "notices",
      [
        "Sidste tilmelding til sommerlejr",
        "Pinse lukket",
        "AFLYST: Tigerholdet 6-9 år",
        "Aflysning i Ordruphallen",
        "UDSKYDES - DKU kampseminar",
        "Weekendlejr i Hadsund er udsat.",
        "Erstatningslokaler Munkegårdsskolen",
        "LOKALEÆNDRING",
        "HOLDÆNDRINGER HELE DAGEN",
        "kl.19 + kl.20-hold: FLYTTET til kl.18",
        "ALLE VOKSENHOLD SLÅET SAMMEN KL.18",
        "BØRN+VOKSNE Kl.18+19+20 træner SAMLET kl.18-19",
        "TILBAGE I ORDRUPHALLEN",
        "Klubben udlånt til Klaus",
        "Lokaler udlånt til Thomas Rytter Kaptain",
        "Danser har den store Sal",
        "Danser har salen VI træner i de nye lokaler",
        "ALLE AFHOLDTE HOLD TRÆNER I JU-JUTSU",
        "Betalingsfrist for nybegyndere",
        "Sidste frist for kontingentbetaling for perioden apr.-sep. 2026",
        "Årsrapport for 2025 sendes til revision",
        "Gi-salg ved Sal 4 (indgangen på stadion-siden) kl. 17.30-18.00",
        "Info-aften for trane- og tiger-holdet",
        "Indskrivning i sortbælte kartotek",
        "Dan ceremoni",
        "KATEGORIER TIL KAIZEN OPEN",
        "INFO: cykelløb i Hillerød, vær opmærksom på logistik",
        "Klub-modul",
        "Placeholder",
        "Forældreugen",
        "Verdensmesterskaberne livestream!🇯🇵🥋",
        "Online IOGKF World Gasshuku",
        "NM 2025 hjælper",
        "VÆGT klub (+18år)",
        "Dangraduering infoaften",
        "Prøv karate gratis i en måned",
        "Kobudo (sai+bo) - kun junior/voksenhold",
        "For-Gradueirng til Sortbælte",
        "Dojo utilgængelig pga DKU Børne- og Juniorsamling",
        "Gratis prøver time for ny karate hold",
        "Klub Kumite",
        "Brochure uddeling - Kom og hjælp",
        "Karate turnering for PANTER holdet",
        "Gladsaxe Karate Cup for Panterholdet",
        "Elite - Hpld 2 (lige uge)",
        "Børneholdet træner fra 18:00-19:00",
        "Voksne kl.18+kl.20: træner sammen",
        "Voksne, 12 år og opefter",
        "Gå-Fællesskabs tur",
        "Greve karates sommerløb",
        "GREVE KARATE Virtuelt RUN",
        "Fredags Cafe for Greve karates børnehold, ungdomshold og konkurrencehold",
        "FredagsSjov for KIDS",
        "Sportskarate Chokoladejulekalender",
        "SKK Vs. ALL - Paintball",
        "KLUBAFTEN FOR KARATEBØRN OG -JUNIORER",
        "Sort og brun bælter se her",
        "Greve karate har plads til flere nye kids (4-6år)",
        "Start af den nye Karatesæson",
        "Start Kata/Kumite hold",
        "Ny Verdensrekord",
        "Instruktør- og bestyrelsesdag",
        "Zoom Test meeting",
        "Juleafslutnig",
        "Julefroksot voksne",
        "Forårsfest voksne",
        "Sommersjov i Skovbo Karateklub",
        "Turtels dag for børnehold I & II",
        "Turtel-aften for alle hold",
        "Gæstetræner til voksenholdet, kl. 13,00",
        "Skolen bruger hallen",
        'Stævneevaluering "Danmarksmesterskaberne 2012" samt "Oyama Cup 2012".',
      ],
    ],
    [
      "what a calendar was left with",
      [
        "Busy",
        "Dæk",
        "Læge",
        "Tandlæge",
        "Hudlæge",
        "test",
        "Test igen",
        "Slet",
      ],
    ],
    [
      "things to buy",
      [
        "DM T-Shirt",
        "DM tshirt",
        "Entrebillet 12år+",
        "Jubilæums-Gasshuku merchandise bestilling",
        "Sportskarate Mundbind",
        "Sportskarate Keyhanger",
        "SIFA Juleskrab",
        "Lotteri",
        "Aftensalg",
        "Brodering af klublogo på gi",
        "Indkøb af GI og beskyttelser for medlemmer",
        "Årsmærker 2017",
        "JKS Sommerlejr Opsparingskonto",
      ],
    ],
    [
      "parties and meals",
      [
        "Sommer fest",
        "Sommerfest",
        "Julefest",
        "Sommerhustur for voksne 2015",
        "Video aften for børn og unge",
        "Fællesbillede",
        "Fælles foto i klubben",
        "Fraflytning af lokalerne",
        "Julefrokost for karate og BJJ",
        "Høstfest",
        "Klubfest",
        "Oktoberfest i november",
        "TIK Pokalfest 2023",
        "Sakurafest for voksne medlemmer",
        "Diskofest",
        "Diskotek",
        "Juletræsfest",
        "Fastelavn for børneholdet",
        "Vi slår katten af tønden kl. 18.00",
        "Halloween-Karate",
        "Juleafslutning",
        "Juleaflsutning for Kidzz hold",
        "Julebanko",
        "Juleklip",
        "Biograftur - Karate Kid Legends",
        "Juleforkost",
        "Jule frokost",
        "Gløgg",
        "Nytårskur for voksne medlemmer",
        "DAN reception",
        "KDG fødselsdag 11 år",
        "10 års fødseldag",
        "Fællesspisning",
        "Middag for voksne medlemmer",
        "Ølsmagning",
        "Pølser i klubben",
        "Teen Pizza aften",
        "Natsu no Grillkai 2025",
        "Voksenhygge",
        "Filmaften for de voksne",
        "Video og popcorn",
        "Videoaften",
        "GKK TEEN aften",
        "Idrætsprisuddeling",
        "Sportsgalla 2025",
      ],
    ],
    [
      "outings and other sports",
      [
        "Klublejr i Løkken",
        "Lalandia",
        "FÆLLESTUR TIL DYREHAVSBAKKEN",
        "Bakkentur",
        "AirTrix",
        "Bowling aften for voksen hold",
        "Kanotur voksenhold",
        "Overnatning i skoven",
        "Svømning",
        "Socialt arrangement for ungdom",
        "Socialdag for Ungdom",
        "Forældreaften i KDG",
        "Forældredag",
        "Familiedag i HKS",
        "Løbetur Rold",
        "Gåtur i Rebild Bakker",
        "Natløb",
        "Nat løb",
        "Roskilde Gadeløb 2019",
        "Skovløb",
        "Fussingø-løb",
        "Aalborg MTB Marathon",
        "Tour de France Roskilde",
        "Triatlon",
        "Håndbold",
        "Danish Open 2027 - BJJ",
        "Brazilian Jiu-Jitsu CAMP",
        "Tekken FightDay",
        "Loppemarked",
      ],
    ],
    [
      "a club's own tournaments",
      [
        "Klubmesterskab",
        "Klubstævne efterår 2019",
        "Klub stævne for børn og unge",
        "Klubturnering",
        "Nissecup i Randers",
      ],
    ],
    [
      "visits to and from schools",
      [
        "Karate-intro Sophienborgskolen",
        "Karateintro 9.klasse",
        "Besøg af skoleklasse",
        "Undervise elever på Præstemoseskolen",
        "Gymnasie-besøg",
        "8 klasse fra Sønderlandsskolen",
        "Rolfkrake skolen's SFO",
      ],
    ],
    [
      "events abroad",
      [
        "Latvia Grand Prix 2027",
        "Slovakia Grand Prix 2027",
        "Arawaza Cup 2027",
        "Lion Cup",
        "LionCup",
        "SKIF karate grand prix Hradec Králové",
        "SprottenWettkampf",
        "Europamesterskaberne Lithauen",
        "JKA Europamesterskaberne Bergen",
        "JKS Verdensmesterskaberne i Amsterdam, Holland",
        "Czech Open 2027",
        "Polish Open 2025",
        "Belgien Open",
        "Swedish Open 2018",
        "Irish Open",
        "Lund Cup",
        "Hamborg Open 2026",
        "Hamburg Open",
        "IKAT Berlin 2027",
        "Liege Open 2026",
        "Karaté de la Province de Liège",
        "Seminar Dublin",
        "Sävsjö Karate Cup 2026",
        "Gothenburg Karate Open",
        "Helsingborg Open",
        "Croatia Open",
        "Lejr i Frankrig",
        "Lejr i Tyskland",
        "Senior EM Armenien",
        "U21 EM Cypern",
        "NM Estland",
        "Karate 1 series A Salzburg",
        "Series A Coruna",
        "Kofukan Cup 2027 i Paris",
        "Senior EM Frankfurt",
        "Chikara Cup - Erfuhrt",
        "Lion cup Luxembourg- Kval stævne Dkarf",
        "WIKF vinterlejr i Sverige",
        "Karatelejr i Stockholm 16+",
        "Kofukan Cup 2025 London",
        "WM Matsuyama",
        "Lisboa Open",
        "NM (Gøteborg)",
        "Budapest Open",
        "Rusland open",
        "Youth League - Venedig",
        "Serie A i Guadalajara",
        "U21 Verdensmesterskaberne - Santiago",
        "Scottish Open - udt. stævne",
        "IJKA World Cup og Kato Shihan Seminar Istanbul",
        "K1 German Open",
        "Banzai Cup",
        "Gasshuku i Düsseldorff med Sensei Torben",
        "'Chojun Miyagi Festival', Carnival Cruise from Miami, Florida",
        "I.S.A Martial Arts Conference",
        "Shurite Martial Arts International Conference",
        "All-Japan",
        "Gasshuku, Prag (Alm. træning for alle andre)",
      ],
    ],
  ])("should leave out %s", (_, titles) => {
    expect(listed(titles)).toEqual([]);
  });

  it.each([
    "Zaragoza, Spanien",
    "Barcelona",
    "Budapest, Ungarn",
    "Nurmijärvi, Finland",
    "Montesilvano, Italien",
    "Bergamo, Italy",
    "Riga, Letland",
    "Tokyo",
    "Tbilisi, Georgia",
    "Lund, Sverige",
    "Stockholm, Sweden",
    "Malmø",
    "Baltiska hallen",
    "Helsingborg Arena",
    "Halmstad",
    "Oslo, Norway",
    "Nottingham England",
    "London, United Kingdom",
    "Bratislava, Slovakia",
    "Bucharest, Romania",
    "Kiel, Tyskland",
    "Erfurt",
    "EPG ARENA / Sporthalle Oberwerth",
    "Horst-Korber-Sportzentrum",
    "Tashkent, Uzbekistan",
    "Warzawa, Polen",
    "Japan",
    "Zoom",
  ])("should leave out an event in or on %s", (location) => {
    expect(isForListing({ title: "Karate Cup", location })).toBe(false);
  });

  it.each<[string, string[]]>([
    [
      "competitions, camps and seminars",
      [
        "Danmarksmesterskaberne",
        "Danish Open",
        "Japan Karate Shotorenmei sommerlejr",
        "Japan aften",
        "Seminar med Keelan Gannon Sensei, 4. dan HDKI Ireland",
        "Begynderstævne",
        "Udtagelsesstævne",
        "Hillerød Cup",
        "DKU Kampsamling",
        "Kodomo Cup (for deltagere på stævneholdet)",
        "Vinterlejr 2017 med t-shirt",
        "Børne- og juniorlejr",
        "Gennembrydningskursus for voksne - både hold 1 og hold 2 møder 17.30",
      ],
    ],
    [
      "trainings with a guest instructor",
      [
        "Træning med Kagawa Shihan",
        "Shihan Murakami 8. dan - Træning",
        "Træning med Takumi Shihan",
        "Nytårtræning med Bura Sensei",
      ],
    ],
    [
      "training camps and seminars",
      [
        "Weekend træningslejr - Birkedal",
        "Træningslejr for begynder børn",
        "JKA Træningslejr og Dangraduering",
        "JKA Kata seminar og træning",
        "DKKO Seminar - Kamptræning v. Dennis Truelsen",
      ],
    ],
    [
      "dan gradings",
      [
        "Dangraduering",
        "Dangraduering - Sommer 2027",
        "Sortbæltegraduering",
        "SHODAN graduering",
        "Sandan-graduering",
      ],
    ],
    [
      "what's open to the public",
      [
        "Kulturnat",
        "Kultur nat",
        "Åbent hus",
        "Japansk marked og åbent hus",
        "Åbent hus og loppemarked i RCYN",
        "Åben hus med grill",
        "Opvisning",
        "Opvisning ved Grundtvigskirkens sommerfest",
        "Opvisning. Pølser, brød, øl og sodavand",
        "Gladsaxe dagen",
        "Gladsaxedagen",
        "Foreningernes Dag 2025",
        "Bilfri Søndag",
        "Fritidsfestival",
        "Prøv en idræt kl 10-12.30",
        "Kvindernes Kampidrætsdag",
        "Kvindernes Kampidrætsdag - Karate-intro",
        "Roskilde Karate Klub 50 års jubilæumsreception",
      ],
    ],
    [
      "what only has a word like those left out",
      [
        "Friluftsfestival",
        "Bushi International Karate Festival 2013",
        "50-års jubilæumsfest med guldtema",
        "Fødselsdagstræning med Toyama Sensei",
        "Underviser: Lacho Sensei",
        "Toyama Sensei kommer for at gæsteundervise",
        "Seminar, forudsat at der er deltagere nok",
        "Samarbejdsstævne",
        "Tumlekids Test",
        "Kumite test match",
        "Stævne for begynderhold",
        "Stævne for Kidzz (6-7 år)",
        "Seminar for tilmeldte: Kata",
        "Pinselejr",
        "Påskelejr",
        "Julekihon",
        "Jujitsu seminar",
        "Camp for begynder børn",
        "Begynder ungdomsstævne",
        "Roskilde Cup - børn, voksne (uerfarne), kata voksne",
        "Mini Kata Stævne",
        "Stævne for mini karate",
      ],
    ],
  ])("should list %s", (_, titles) => {
    expect(listed(titles)).toEqual(titles);
  });

  it("should list an event in Denmark, or without a place", () => {
    expect(
      isForListing({ title: "Karate Cup", location: "Grøndal MultiCenter" }),
    ).toBe(true);
    expect(isForListing({ title: "Karate Cup" })).toBe(true);
  });

  it("should list what's for a federation's members only for them", () => {
    const titles = [
      "Aspirantsamling",
      "Talentcenter Øst - Kata",
      "JKA: Landsholdstræning",
      "Landsholdssamling - Kata (Odense)",
      "Instruktør samling",
      "Dansk Karate Forbund - Træner 2B",
      "Senior Precamp EM",
      "Dommerkursus",
      "Instruktørkursus",
      "Dommer kursus Viborg",
      "Dommer og official stævne",
      "Licensinstruktørkursus DKarF",
      "DAN kollegie i Saiko , Odense",
      "Dommeruddannelse i Shobu Ippon Danmark",
      "DKF træner assistent uddannelse",
      "Dkarf kursus: kata 2",
      "DkarF. Kumite 1",
    ];
    const forMembers = (title: string) =>
      isForListing({ title }, { forMembers: true });
    expect(listed(titles)).toEqual([]);
    expect(titles.filter(forMembers)).toEqual(titles);
    // Not what's closed, paid for or a club's own, even for its members
    expect(
      [
        "Dkarf talent-center - lukket arrangement",
        "Talentcenterlicens forår 2025",
        "Bestyrelsesmøde",
        "Træning",
      ].filter(forMembers),
    ).toEqual([]);
  });
});

describe("LiveView", () => {
  it("should render a page and what changes in it", () => {
    const view = new LiveView();
    view.merge({ s: ["<p>", " and ", "</p>"], 0: "a", 1: "b" });
    expect(view.html()).toBe("<p>a and b</p>");
    view.merge({ 1: "c" });
    expect(view.html()).toBe("<p>a and c</p>");
  });
  it("should render a list, changed, moved and shortened", () => {
    const view = new LiveView();
    view.merge({
      s: ["<ul>", "</ul>"],
      0: { s: ["<li>", "</li>"], k: { 0: { 0: "a" }, 1: { 0: "b" }, kc: 2 } },
    });
    expect(view.html()).toBe("<ul><li>a</li><li>b</li></ul>");
    view.merge({ 0: { k: { 0: 1, 1: [0, { 0: "c" }], kc: 2, km: 1 } } });
    expect(view.html()).toBe("<ul><li>b</li><li>c</li></ul>");
    view.merge({ 0: { k: { kc: 1 } } });
    expect(view.html()).toBe("<ul><li>b</li></ul>");
    // An entry added again is new, not what was in its place
    view.merge({ 0: { k: { 1: { 0: "d" }, kc: 2 } } });
    expect(view.html()).toBe("<ul><li>b</li><li>d</li></ul>");
  });
  it("should forget the parts of an entry a list dropped", () => {
    const view = new LiveView();
    view.merge({
      s: ["<p>", "</p>"],
      0: { s: ["", ":", ";"], k: { 0: { 0: "a", 1: "1" }, kc: 1 } },
    });
    view.merge({ 0: { k: { kc: 0 } } });
    view.merge({ 0: { k: { 0: { 0: "b" }, kc: 1 } } });
    expect(view.html()).toBe("<p>b:;</p>");
  });
  it("should render a list's entries with its templates", () => {
    const view = new LiveView();
    view.merge({
      s: ["<ul>", "</ul>"],
      0: {
        s: ["<li>", "</li>"],
        p: { 0: ["<b>", "</b>"] },
        k: { 0: { 0: { s: 0, 0: "a" } }, kc: 1 },
      },
    });
    expect(view.html()).toBe("<ul><li><b>a</b></li></ul>");
    // The template's strings are kept for what comes later
    view.merge({ 0: { k: { 0: { 0: { 0: "b" } }, kc: 1 } } });
    expect(view.html()).toBe("<ul><li><b>b</b></li></ul>");
  });
  it("should render components, and one with another's strings", () => {
    const view = new LiveView();
    view.merge({
      s: ["<div>", "</div>"],
      0: 1,
      c: { 1: { s: ["<i>", "</i>"], 0: "a" } },
    });
    expect(view.html()).toBe("<div><i>a</i></div>");
    view.merge({ c: { 1: { 0: "b" } } });
    expect(view.html()).toBe("<div><i>b</i></div>");
    // Component 2 has the strings component 1 had before this diff
    view.merge({ 0: 2, c: { 2: { s: -1, 0: "c" } } });
    expect(view.html()).toBe("<div><i>c</i></div>");
  });
  it("should render a Holdsport calendar's months as they're stepped through", () => {
    const pages = renderLiveReplies(
      JSON.parse(fixture("gilleleje-karate.dk-calendar.json")),
    );
    expect(
      pages.map((page) =>
        cheerio.load(page)(".fc-toolbar-title").text().trim(),
      ),
    ).toEqual([
      "december 2026",
      "december 2026",
      "november 2026",
      "oktober 2026",
    ]);
  });
});

describe("parseHoldsportCalendar", () => {
  const calendar = (club: string) =>
    parseHoldsportCalendar(
      renderLiveReplies(JSON.parse(fixture(`${club}-calendar.json`))),
    );
  const named = (activities: ReturnType<typeof calendar>, name: string) =>
    activities.filter((activity) =>
      cheerio.load(activity.title).text().includes(name),
    );

  it("should have each activity once, though months show the days around them", () => {
    const activities = calendar("gilleleje-karate.dk");
    expect(new Set(activities.map((a) => a.id)).size).toBe(activities.length);
  });
  it("should join a holiday's pieces in each week, as whole days", () => {
    const [holiday] = named(calendar("gilleleje-karate.dk"), "Juleferie");
    // As Holdsport's activities had it as JSON: midnight to midnight
    expect([holiday.allDay, holiday.start, holiday.end]).toEqual([
      true,
      new Date("2026-12-19T00:00:00+01:00"),
      new Date("2027-01-03T00:00:00+01:00"),
    ]);
  });
  it("should end an activity over two days on its last day", () => {
    const [gasshuku] = named(
      calendar("holdsport.net-hvidovre-karateskole"),
      "Dansk Gasshuku",
    );
    expect([gasshuku.allDay, gasshuku.start, gasshuku.end]).toEqual([
      false,
      new Date("2026-11-28T13:30:00+01:00"),
      new Date("2026-11-29T15:30:00+01:00"),
    ]);
  });
  it("should join an activity's pieces from months stepped through backwards", () => {
    // A camp from Saturday 2 to Tuesday 5 January, in two weeks: a piece on
    // the Saturday spanning two days, and one on the Monday spanning two.
    // The later month is read first
    const month = (day: string) =>
      `<table><tr><td data-date="${day}">
        <div class="fc-daygrid-event" data-event-id="1" data-span="2"
          style="--event-bg: #e6391f26;">
          <div class="inner_event_wrapper"><div>Vinterlejr</div></div>
          <div class="activity_tooltip_wrapper">
            <div class="activity_tooltip_subinfo"><i class="fa-clock"></i>
              10:00 - 15:00</div>
          </div>
        </div>
      </td></tr></table>`;
    const [camp, ...others] = parseHoldsportCalendar([
      month("2027-01-04"),
      month("2027-01-02"),
    ]);
    expect(others).toEqual([]);
    expect([camp.id, camp.event_type, camp.allDay]).toEqual([1, 4, false]);
    expect([camp.start, camp.end]).toEqual([
      new Date("2027-01-02T10:00:00+01:00"),
      new Date("2027-01-05T15:00:00+01:00"),
    ]);
  });
  it("should know Holdsport's own types by their colours, with or without transparency", () => {
    const activities = calendar("taifu.dk");
    expect(named(activities, "Toyama sensei")[0]).toMatchObject({
      event_type: 9,
      color: "#ff69b4",
    });
    expect(named(activities, "Øresund Kyu Cup")[0].event_type).toBe(4);
    expect(named(activities, "Basis børn")[0].event_type).toBe(2);
    // A club's own type, with no number
    expect(named(activities, "Juleferie")[0]).toMatchObject({
      event_type: 0,
      color: "#808080",
    });
    expect(
      named(calendar("gilleleje-karate.dk"), "Øvede - Træning")[0],
    ).toMatchObject({
      event_type: 0,
      color: "#06fb00",
    });
  });
  it("should give the times, place and teams in the tooltip, as Holdsport's JSON did", () => {
    const [cup] = named(calendar("gilleleje-karate.dk"), "Øresunds Kyu Cup");
    const $ = cheerio.load(cup.tooltip);
    const line = (icon: string) =>
      $(".activity_tooltip_subinfo").has(icon).text().trim();
    expect(line(".fa-clock")).toBe("09:30 - 17:00");
    expect(line(".fa-location-pin")).toBe(
      "Usserød Skole: Gl. Byvej 10, 2970 Hørsholm",
    );
    expect(line(".fa-people-group")).toBe("Gilleleje Karate Klub");
    expect(cup.start).toEqual(new Date("2026-11-01T09:30:00+01:00"));
    expect(cup.end).toEqual(new Date("2026-11-01T17:00:00+01:00"));
  });
});

describe("parseHoldsportEvents", () => {
  const events = parseHoldsportEvents(
    parseHoldsportCalendar(
      renderLiveReplies(
        JSON.parse(fixture("gilleleje-karate.dk-calendar.json")),
      ),
    ),
  );
  it("should name and place an event in plain words, without its time", () => {
    expect(events.find((e) => e.title === "Øresunds Kyu Cup")).toMatchObject({
      title: "Øresunds Kyu Cup",
      location: "Usserød Skole: Gl. Byvej 10, 2970 Hørsholm",
      description:
        "Øresunds Kyu Cup 09:30 - 17:00 Usserød Skole: Gl. Byvej 10, 2970 Hørsholm Gilleleje Karate Klub",
    });
  });
  it("should end a whole-day event at the end of its last day", () => {
    const holiday = events.find((e) => e.title === "Juleferie Lukket")!;
    expect([holiday.start, holiday.end]).toEqual([
      new Date("2026-12-19T00:00:00+01:00"),
      new Date("2027-01-02T23:59:59.999+01:00"),
    ]);
  });
  it("should read times kept as JSON", () => {
    const [kept] = parseHoldsportEvents(
      JSON.parse(JSON.stringify(events.slice(0, 1))),
    );
    expect(kept.start).toEqual(events[0].start);
  });
});

// The class list's names, tidied for show. The list keeps a name's last two
// words together with a no-break space, which isn't what's tested here
describe("cleanClassName", () => {
  it.each([
    // Spaces just inside brackets, and none before one
    ["Pandaer ( 8-10 år)", "Pandaer (8-10 år)"],
    ["4 Kyu – Dan, (violet/brun/sort )", "4 Kyu – Dan, (violet/brun/sort)"],
    ["Panter 4-6 år(nye+let øvede)", "Panter 4-6 år (nye+let øvede)"],
    ["Instruktør(er)", "Instruktør(er)"],
    // A team's year, but not a start date
    ["Nybegyndere 2025 (7-13år)", "Nybegyndere (7-13år)"],
    [
      "Familiehold (Forældre & Barn) - Start januar 2027",
      "Familiehold (Forældre & Barn) - Start januar 2027",
    ],
    // A sentence in brackets
    ["Kobra (5 årige) (De små træner en halv time )", "Kobra (5 årige)"],
    // What's left after a removal
    [
      "Kumite (alle grader) (obligatorisk for alle hold)",
      "Kumite (obligatorisk for alle hold)",
    ],
    ["Traditionel karate Øvede (alle aldre)", "Traditionel karate Øvede"],
  ])("%s", (name, expected) => {
    expect(cleanClassName(name).replaceAll("\u00a0", " ")).toBe(expected);
  });
  it("should leave out the club's own name", () => {
    expect(
      cleanClassName(
        "Fitness, CombatFitness, Sydkystens Karate Klub",
        "Sydkystens Karate Klub",
      ),
    ).toBe("Fitness, CombatFitness");
  });
});
