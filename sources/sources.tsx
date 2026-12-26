import { TZDate } from "@date-fns/tz";
import * as cheerio from "cheerio";
import { omit } from "next/dist/shared/lib/router/utils/omit";
import {
  ageFromAgeGroups,
  danishTime,
  fillEmbeds,
  getAgeAndRankFromClassName,
  parseOrganizationSchedule,
  parseViborgKampsportEvents,
  renderClasses,
} from "../utils.server";
import { dkarfSources } from "./federations/dkarf";
import { dkuSources } from "./federations/dku";
import { iogkfSources } from "./federations/iogkf";
import { wkbSources } from "./federations/wkb";
import type {
  FightCollectiveEvent,
  KumiteTechnologyEventsResponse,
  LoadParams,
} from "./sourceTypes";
import {
  facebookCalendar,
  fetch$,
  fetch1,
  fetchClasses,
  fetchHoldsportClasses,
  fetchHoldsportEvents,
  fetchIcsEvents,
  fetchJson,
  fetchKlubModul,
  fetchKlubmodulClasses,
  fetchMentoclub,
  fetchText,
  fetchTableEvents,
  fetchYearListEvents,
  ownUserAgent,
} from "./sourceUtils";

// Shinchukai Karate Do's clubs share a page, a column each under its town:
// "Sorø" > "Træningstider:" > "Mandag" > "Begyndere/Voksne: 18:30-20:00". The
// town isn't a team, and times without a name of their own are trainings
const shinchukaiClasses =
  (town: string) =>
  async ({ now }: { now: Date }) => {
    const $ = cheerio.load(
      await fetchText(
        "https://www.shinchukai.dk/klubber/",
        undefined,
        undefined,
        (text) => text.includes("Træningstider"),
      ),
    );
    const column = $(".wpb_column")
      .toArray()
      .find((el) => $(el).find("h2").first().text().trim() === town);
    if (!column) return [];
    $(column).find("h2").remove();
    return renderClasses($(column), now, { unnamed: "Træning" });
  };

export const eventsSources = (
  [
    {
      sourceId: "jundokan-danmark-ogkk-shibu",
      name: "Jundokan Danmark OGKK Shibu",
      type: "federation",
      federation: ["ogkk"],
      websiteUrl: "https://jundokan.dk/",
    },
    {
      sourceId: "dansk-wadokai-karatedo",
      name: "Dansk Wadokai Karatedo",
      type: "federation",
      // JKF Wadokai's Danish branch. Its activities page names no dates and
      // its Facebook is a group; its clubs are logos on "Vores klubber"
      federation: ["dwk"],
      websiteUrl: "https://wadokai.dk/",
    },
    {
      sourceId: "jundokan-kobenhavn",
      name: "Jundokan København",
      // It trains in DGI-byen, Tietgensgade 65
      zip: "1704",
      type: "club",
      federation: ["ogkk", "dkarf"],
      calendars: [
        {
          calendarUrl: "https://karatekbh.dk/events/",
          loadEvents: () =>
            fetchIcsEvents(
              "https://calendar.google.com/calendar/ical/karatekbh%40gmail.com/public/basic.ics",
            ),
        },
      ],
      classesUrl: "https://karatekbh.dk/traeningstider/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://karatekbh.dk/traeningstider/", now, {
          // "Mini-karate (4-6 år)", "børnehold (fra 7 år)", "ungdomshold (fra
          // 11 år)", "Voksne, over 18 år"
          ages: {
            mini: { min: 4, max: 6 },
            børn: { min: 7, max: 10 },
            ungdom: { min: 11, max: 17 },
            voksne: { min: 18, max: null },
          },
        }),
    },
    {
      sourceId: "praesto-karate-klub",
      name: "Præstø Karate Klub",
      zip: "4720",
      type: "club",
      federation: ["ogkk"],
      calendars: [
        {
          calendarUrl: "https://praestoekarate.dk/begivenheder/",
          loadEvents: () =>
            fetchIcsEvents(
              "https://calendar.google.com/calendar/ical/praestoekarateklub@gmail.com/public/basic.ics",
            ),
        },
      ],
      classesUrl: "https://praestoekarate.dk/traeningstider/",
      // Sunday's time has no name; the black-belt class is named by its belt
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://praestoekarate.dk/traeningstider/", now, {
          unnamed: "Træning",
          federation: "ogkk",
          // Its fees: "8år-15år", "Fra 16år og op"
          ages: {
            børn: { min: 8, max: 15 },
            voksne: { min: 16, max: null },
          },
        }),
    },
    {
      sourceId: "skovbo-karate-klub",
      name: "Skovbo Karate Klub",
      zip: "4632",
      type: "club",
      federation: ["ogkk"],
      classesUrl: "https://skovbokarate.dk/#hold",
      // Each card has the team's name as a heading, a label above it giving its
      // age or level ("Fra 8 år", "Øvede"), and its days and times
      loadClasses: ({ now }: { now: Date }) =>
        fetch$("https://skovbokarate.dk/").then(($) =>
          $(".schedule-row")
            .toArray()
            .flatMap((row) => {
              const name = $(row).find("h3").text().trim();
              const label = $(row).find(".schedule-name > p").text().trim();
              const { ageRange, rankRange } = getAgeAndRankFromClassName(label);
              return renderClasses($(row).find(".schedule-times"), now, {
                className: name,
              }).map((c) => ({
                ...c,
                // "Børneholdet er for børn og unge i alderen 8–12 år"; the
                // other team is "unge & voksne"
                ageRange: ageFromAgeGroups(name, ageRange, {
                  børn: { min: 8, max: 12 },
                  ungdom: { min: 13, max: 17 },
                  voksne: { min: 18, max: null },
                }),
                rankRange,
              }));
            }),
        ),
      calendars: [facebookCalendar("https://www.facebook.com/SkovboKarate")],
    },
    {
      sourceId: "stevns-karate-klub",
      name: "Stevns Karateklub",
      zip: "4660",
      type: "club",
      federation: ["ogkk"],
      calendars: [
        {
          calendarUrl: "https://stevnskarateklub.dk/?page_id=92",
        },
      ],
      classesUrl: "https://stevnskarateklub.dk/?page_id=54",
      // "Træning for øvrige" on Thursdays follows the class for 10-8 kyu, so
      // it's for 7 kyu and up
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://stevnskarateklub.dk/?page_id=54", now, {
          federation: "ogkk",
        }).then((classes) =>
          classes.map((c) =>
            c.className === "Træning for øvrige"
              ? { ...c, rankRange: { min: -7, max: null } }
              : c,
          ),
        ),
    },
    {
      sourceId: "faxe-karate-klub",
      name: "Faxe Karate Klub",
      zip: "4640",
      type: "club",
      federation: ["ogkk"],
      calendars: [
        {
          calendarUrl: "http://faxekarate.dk/?page_id=138",
        },
      ],
      classesUrl: "http://faxekarate.dk/?page_id=167",
      // The classes are named by belt colour: "Gul", "GRØN- BLÅ – BRUN"
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("http://faxekarate.dk/?page_id=167", now, {
          federation: "ogkk",
        }),
    },
    {
      sourceId: "broderup-karate-klub",
      name: "Brøderup Karate Klub",
      zip: "4733",
      type: "club",
      federation: ["ogkk"],
      calendars: [
        {
          calendarUrl: "https://broederupkarate.dk/index.php/arrangementer/",
        },
      ],
      classesUrl: "https://broederupkarate.dk/index.php/programs/",
      // Each team has its own page
      loadClasses: ({ now }: { now: Date }) =>
        Promise.all(
          ["kidshold", "juniorhold", "voksenhold"].map((page) =>
            fetchClasses(
              `https://broederupkarate.dk/index.php/services/${page}/`,
              now,
              {
                federation: "ogkk",
                // "Holdene er for børn fra ca. 6-9 år" (Kids), "fra ca. 10-16
                // år" (juniors); the adults are older
                ages: {
                  kids: { min: 6, max: 9 },
                  junior: { min: 10, max: 16 },
                  voksne: { min: 17, max: null },
                },
              },
            ),
          ),
        ).then((teams) => teams.flat()),
    },
    {
      sourceId: "vester-hjermitslev-karate-klub",
      name: "Vester Hjermitslev Karate Klub",
      // Lunden, Assenbækvej 33, V. Hjermitslev
      zip: "9700",
      type: "club",
      federation: ["ogkk"],
      classesUrl: "https://vhjermitslev.dk/idraetsforening/kreaklubben/",
      // The one class is named by a sentence: "Vi træner i Lunden onsdage kl.
      // 17.00 - 18.30"
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://vhjermitslev.dk/idraetsforening/kreaklubben/",
          now,
          { className: "Træning" },
        ),
    },
    // Two of Jundokan's dojos without a site of their own, so its page of
    // dojos, which gives their places and contacts
    {
      sourceId: "haarlev-karate-klub",
      name: "Hårlev Karate Klub",
      // Hotherskolen, Faxevej 4
      zip: "4652",
      type: "club",
      federation: ["ogkk"],
      websiteUrl: "https://jundokan.dk/dojoer",
    },
    {
      sourceId: "susaa-karateklub",
      name: "Suså Karateklub",
      // Its contact address; the page names no hall
      zip: "4690",
      type: "club",
      federation: ["ogkk"],
      websiteUrl: "https://jundokan.dk/dojoer",
    },
    {
      sourceId: "karatestævner",
      name: "Karatestævner",
      type: "platform",
      calendars: [
        {
          calendarUrl: "https://xn--karatestvner-edb.dk/",
          loadEvents: () =>
            fetchIcsEvents(`https://karatestævner.dk/eksport/alle-alle.ics`),
        },
      ],
    },
    {
      sourceId: "hadsund-karate-skole",
      name: "Hadsund Karate Skole",
      zip: "9560",
      type: "club",
      federation: ["dao", "dif", "dai"],
      calendars: [
        {
          calendarUrl: "https://ashiharahadsund.dk/kalender/",
          loadEvents: () =>
            fetchIcsEvents(
              `https://calendar.google.com/calendar/ical/ashiharakaratehadsund@gmail.com/public/basic.ics`,
            ).then((events) =>
              events.map((e) => {
                let summary = e.summary;
                let location = e.location;
                if (!location && e.summary?.includes("i Randers")) {
                  location = "Randers Karate Skole";
                  summary = summary.replace("i Randers", "").trim();
                }

                return { ...e, summary, location };
              }),
            ),
        },
      ],
      // The schedule is in the footer of every page
      classesUrl: "https://ashiharahadsund.dk/undervisning/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://ashiharahadsund.dk/undervisning/", now, {
          // Its fees: children "under 14 år", adults "over 14 år"
          ages: {
            børn: { min: null, max: 13 },
            voksne: { min: 14, max: null },
          },
        }),
    },
    {
      sourceId: "ashihara-karate-sonderborg",
      name: "Ashihara Karate Sønderborg",
      zip: "6400",
      type: "club",
      federation: ["dao"],
      classesUrl: "https://www.ashihara-sonderborg.dk/teams",
      // Friday's classes are shared, listed under both teams: "Kata træning
      // fælles med voksenholdet", "Kata træning fælles med børneholdet"
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.ashihara-sonderborg.dk/teams", now, {
          // Its teams: children "mellem 10 og 14 år", adults "fra 15 år og op"
          ages: {
            børn: { min: 10, max: 14 },
            voksne: { min: 15, max: null },
          },
        }).then((classes) =>
          classes
            .map((c) => ({
              ...c,
              className: c.className.replace(/\s*fælles med \S+$/i, ""),
            }))
            .filter(
              (c, i, all) =>
                all.findIndex(
                  (o) =>
                    o.className === c.className &&
                    o.weekday === c.weekday &&
                    o.nextStart.getTime() === c.nextStart.getTime(),
                ) === i,
            ),
        ),
      calendars: [
        {
          calendarUrl: "https://www.ashihara-sonderborg.dk/",
          loadEvents: () =>
            fetchIcsEvents(
              `https://calendar.google.com/calendar/ical/ashihara.karate.sonderborg%40gmail.com/public/basic.ics`,
            ).then((events) =>
              events.map((e) => {
                let summary = e.summary;
                let location = e.location;
                if (!location && e.summary?.includes("i Randers")) {
                  location = "Randers Karate Skole";
                  summary = summary.replace("i Randers", "").trim();
                }

                return { ...e, summary, location };
              }),
            ),
        },
      ],
    },
    {
      sourceId: "jeff-speakman-kenpo-5-0-himmerland",
      name: "Jeff Speakman’s Kenpo 5.0 - Himmerland",
      zip: "9640",
      type: "club",
      federation: ["jsmaf"],
      classesUrl: "https://www.jeffspeakman.dk/2021/05/09/traeningstider/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.jeffspeakman.dk/2021/05/09/traeningstider/",
          now,
        ),
      calendars: [
        facebookCalendar("https://www.facebook.com/jeffspeakman5.0himmerland"),
      ],
    },
    {
      sourceId: "otterup-kenpo-selvforsvars-studio",
      name: "Otterup Kenpo Selvforsvars Studio",
      zip: "5450", // Otterup
      type: "club",
      // Ed Parker's Kenpo Karate, as Kenpo Studio Denmark, with no
      // federation named on its site
      websiteUrl: "https://kenpo.dk/",
      classesUrl: "https://kenpo.dk/traeningstider/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://kenpo.dk/traeningstider/", now),
      calendars: [facebookCalendar("https://www.facebook.com/kenpodk")],
    },
    {
      sourceId: "bushido-karate-organisation",
      name: "Bushido Karate Organisation",
      zip: "6950", // Ringkøbing
      type: "club",
      // One club training in Ringkøbing (Vesterhavshallen), Videbæk, Skjern
      // and Kibæk, all of its teams on one page
      websiteUrl: "https://ringkobingkarate.webnode.dk/",
      classesUrl: "https://ringkobingkarate.webnode.dk/om-klubben/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://ringkobingkarate.webnode.dk/om-klubben/", now),
    },
    {
      sourceId: "karateklubben-danish-kyokushin",
      name: "Karateklubben Danish Kyokushin",
      zip: "2100", // Idrætshuset, Gunnar Nu Hansens Plads, Østerbro
      type: "club",
      // Kyokushin, "independent of the organisations within Kyokushin", as
      // Nordhavn Avis quotes it in October 2026. Its site is on Simply.com,
      // whose firewall turns us away, so linked only
      websiteUrl: "https://danish-kyokushin.dk/",
    },
    {
      sourceId: "roskilde-karatecenter",
      name: "Roskilde KarateCenter",
      zip: "4000", // Roskilde Katedralskole
      type: "club",
      // Kyokushin, since 2025, with no organisation named on its site
      websiteUrl: "https://www.roskildekaratecenter.dk/",
      classesUrl: "https://www.roskildekaratecenter.dk/praktisk-info",
      // One time for everyone, unnamed: "Vi træner: Mandag og onsdag kl.
      // 17:15-18:15."
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.roskildekaratecenter.dk/praktisk-info", now, {
          unnamed: "Træning",
        }),
    },
    {
      sourceId: "shinchukai-karate-do-soroe",
      name: "Shinchukai Karate Do Sorø",
      // Borgerskolen
      zip: "4180",
      type: "club",
      // Sorø Karateklub in the CVR register, active
      websiteUrl: "https://www.shinchukai.dk/",
      classesUrl: "https://www.shinchukai.dk/klubber/",
      loadClasses: shinchukaiClasses("Sorø"),
    },
    {
      sourceId: "shinchukai-karate-do-koebenhavn",
      name: "Shinchukai Karate Do København",
      // Langelinieskolen and Vibenshus Skole, Østerbro
      zip: "2100",
      type: "club",
      websiteUrl: "https://www.shinchukai.dk/",
      classesUrl: "https://www.shinchukai.dk/klubber/",
      loadClasses: shinchukaiClasses("København"),
    },
    {
      sourceId: "budokan-aarhus",
      name: "Budokan Aarhus",
      zip: "8270", // Øster Parkvej 2, Højbjerg
      type: "club",
      // Karate with self-defence, its Saturdays in protective gear. Only on
      // Motivu, whose Cloudflare check turns us away, so linked only
      websiteUrl: "https://motivu.dk/klubber/2830/budokan-aarhus",
    },
    {
      sourceId: "complete-karate",
      name: "Complete Karate",
      zip: "9600", // Aars, Aars Skole
      type: "club",
      // Its own self-defence system built on karate, since 1982
      websiteUrl: "http://completekarate.dk/",
      classesUrl: "http://completekarate.dk/side/23",
      // The site asks which of its clubs first, by an ASP.NET form, and keeps
      // the answer in the session: Aars, its only one
      loadClasses: async ({ now }: { now: Date }) => {
        const home = await fetch1("http://completekarate.dk/");
        const $ = cheerio.load(await home.text());
        const target = $("a")
          .toArray()
          .find((a) => $(a).text().trim() === "Aars")
          ?.attribs.href?.match(/__doPostBack\('([^']+)'/)?.[1];
        if (!target) return [];
        const form = new URLSearchParams({
          __EVENTTARGET: target,
          __EVENTARGUMENT: "",
        });
        for (const input of $("input[type=hidden]").toArray()) {
          if (input.attribs.name && input.attribs.name !== "__EVENTTARGET") {
            form.set(input.attribs.name, input.attribs.value ?? "");
          }
        }
        // The session the first visit gives keeps the club chosen
        const Cookie = home.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; ");
        await fetch1("http://completekarate.dk/", undefined, {
          method: "POST",
          body: form,
          headers: { Cookie },
        });
        return renderClasses(
          await fetchText(
            "http://completekarate.dk/side/23",
            undefined,
            { headers: { Cookie } },
            (text) => /Hvornår/.test(text),
          ),
          now,
        );
      },
      calendars: [facebookCalendar("https://www.facebook.com/CompleteKarate")],
    },
    {
      sourceId: "amager-karateskole",
      name: "Amager Karateskole",
      zip: "2300",
      type: "club",
      federation: ["kwo-smo"],
      calendars: [
        {
          calendarUrl:
            "https://www.amagerkarateskole.dk/klub/jinzen-do/sider/h1-style-text-align-center-kalender-h1",
          loadEvents: (loadParams: LoadParams) =>
            fetchHoldsportEvents(
              "https://www.amagerkarateskole.dk/klub/jinzen-do/sider/h1-style-text-align-center-kalender-h1",
              loadParams,
            ).then((events) =>
              events.filter((e) => e.event_type !== 2 && e.event_type !== 3),
            ),
        },
      ],
      classesUrl:
        "https://www.amagerkarateskole.dk/klub/jinzen-do/sider/traeningstider-og-info",
      // The site's times leave out when Sunday's class ends: "kl. 16:
      // Fælles kamptræning – Øvede"
      loadClasses: ({ now }: { now: Date }) =>
        fetchHoldsportClasses(
          "https://www.amagerkarateskole.dk/klub/jinzen-do/sider/h1-style-text-align-center-kalender-h1",
          now,
        ),
    },
    {
      sourceId: "kyokushin-karate-nykobing-sjaelland",
      name: "Kyokushin Karate Nykøbing Sjælland",
      zip: "4500",
      type: "club",
      federation: ["kwo-smo"],
      classesUrl: "https://kyokushin-karate.dk/cms/TeamOverviewAlt.aspx/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchKlubmodulClasses("https://kyokushin-karate.dk/cms/", now),
      calendars: [
        {
          calendarUrl: "https://kyokushin-karate.dk/cms/EventOverview.aspx",
          loadEvents: (loadParams: LoadParams) =>
            fetchKlubModul("https://kyokushin-karate.dk/cms/", loadParams),
        },
      ],
    },
    {
      sourceId: "tst-karate-skole",
      name: "TST Karate Skole",
      zip: "8381",
      type: "club",
      federation: ["dwk", "dkarf"],
      calendars: [
        {
          calendarUrl:
            "https://www.tstkarateskole.dk/klub/tst-karate-skole/sider/h1-style-text-align-center-kalender-h1",
          loadEvents: (loadParams: LoadParams) =>
            fetchHoldsportEvents(
              "https://www.tstkarateskole.dk/klub/tst-karate-skole/sider/h1-style-text-align-center-kalender-h1",
              loadParams,
            ).then((events) => events.filter((e) => e.event_type !== 2)),
        },
      ],
      classesUrl:
        "https://www.tstkarateskole.dk/klub/tst-karate-skole/sider/h1-style-text-align-center-kalender-h1",
      // "Stævnetræning KUN fra gult bælte og opefter"
      loadClasses: ({ now }: { now: Date }) =>
        fetchHoldsportClasses(
          "https://www.tstkarateskole.dk/klub/tst-karate-skole/sider/h1-style-text-align-center-kalender-h1",
          now,
          {
            monGrades: false,
            federation: "dwk",
            // Its teams: "Aldersgrænse: 9-13 år", juniors 14-17 år, "18 år og op"
            ages: {
              børn: { min: 9, max: 13 },
              junior: { min: 14, max: 17 },
              voksne: { min: 18, max: null },
            },
          },
        ),
    },
    {
      sourceId: "wado-karate-academy",
      name: "Wado Karate Academy",
      zip: "8722", // Hedensted
      type: "club",
      // On Dansk Wado-Kai's list of clubs. Its teams are on Conventus, which
      // turned us away, and its Facebook is a group, whose events aren't
      // public
      federation: ["dwk"],
      websiteUrl: "https://wadokarate.dk/",
    },
    {
      sourceId: "hammel-karate-klub",
      name: "Hammel Karate Klub",
      zip: "8450",
      type: "club",
      federation: ["dwk", "dkarf"],
      websiteUrl: "https://hgfhammel.dk/karate/",
      calendars: [
        {
          calendarUrl: "https://hgfhammel.dk/karate/",
          loadEvents: () =>
            fetchIcsEvents(
              "https://calendar.google.com/calendar/ical/6a59a68fd34ed21d65dcd8e287f7ea0ac024dad0918733cc5a6a01a1d6b959d7%40group.calendar.google.com/public/basic.ics",
            ),
        },
      ],
      classesUrl: "https://hgfhammel.dk/karate/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://hgfhammel.dk/karate/", now, { monGrades: false }),
    },
    {
      sourceId: "rodovre-karateskole",
      name: "Rødovre Karateskole",
      zip: "2610",
      type: "club",
      federation: ["dwk", "dkarf"],
      websiteUrl: "https://www.roedovrekarateskole.dk/",
      classesUrl: "https://www.roedovrekarateskole.dk/tid-sted/",
      // DWK's kids grade in kyu, not mon
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.roedovrekarateskole.dk/tid-sted/", now, {
          monGrades: false,
        }),
      calendars: [
        {
          calendarUrl: "https://www.roedovrekarateskole.dk/aktiviteter/",
          // Its activities; the tables below them are dates of extra trainings
          loadEvents: (loadParams: LoadParams) =>
            fetchTableEvents(
              "https://www.roedovrekarateskole.dk/aktiviteter/",
              loadParams,
            ),
        },
        facebookCalendar("https://www.facebook.com/roedovrekarateskole"),
      ],
    },
    {
      sourceId: "arhus-karate-skole",
      name: "Århus Karate Skole",
      zip: "8200",
      type: "club",
      federation: ["dwk", "dkarf"],
      websiteUrl: "https://www.aarhus-karate-skole.dk/",
      classesUrl:
        "https://www.aarhus-karate-skole.dk/tr%C3%A6ning/hold%20og%20tider.html",
      // DWK's kids grade in kyu, not mon
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.aarhus-karate-skole.dk/tr%C3%A6ning/hold%20og%20tider.html",
          now,
          { monGrades: false },
        ),
      calendars: [
        {
          calendarUrl:
            "https://www.aarhus-karate-skole.dk/Om%20os/kalender.html",
        },
      ],
    },
    {
      sourceId: "silkeborg-karateklub",
      name: "Silkeborg Karateklub",
      zip: "8600",
      type: "club",
      federation: ["dwk", "dkarf"],
      websiteUrl: "https://www.silkeborgkarateklub.dk/silkeborg_karateklub/",
      classesUrl: "https://www.silkeborgkarateklub.dk/traeningstider/",
      // DWK's kids grade in kyu, not mon
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.silkeborgkarateklub.dk/traeningstider/",
          now,
          {
            monGrades: false,
            // "Børneholdene er for børn fra 8 år til 13 år. Derudover har vi
            // Junior (14-17 år) og senior (18-? år)"
            ages: {
              børn: { min: 8, max: 13 },
              junior: { min: 14, max: 17 },
              voksne: { min: 18, max: null },
            },
          },
        ),
    },
    {
      sourceId: "keikokan-karate-kobudo-ryu",
      name: "Keikokan Karate Kobudo Ryu",
      zip: "2770",
      // okinawa shorin-ryu shorin-kan
      federation: ["osk", "dgi"],
      type: "club",
      calendars: [
        {
          calendarUrl:
            "https://www.keikokan.dk/klub/keikokan-karate-kobudo-ryu/sider/h1-style-text-align-center-kalender-h1",
          loadEvents: (loadParams: LoadParams) =>
            fetchHoldsportEvents(
              "https://www.keikokan.dk/klub/keikokan-karate-kobudo-ryu/sider/h1-style-text-align-center-kalender-h1",
              loadParams,
            ).then((events) => events.filter((e) => e.event_type !== 2)),
        },
      ],
      classesUrl:
        "https://www.keikokan.dk/klub/keikokan-karate-kobudo-ryu/sider/h1-style-text-align-center-kalender-h1",
      loadClasses: ({ now }: { now: Date }) =>
        fetchHoldsportClasses(
          "https://www.keikokan.dk/klub/keikokan-karate-kobudo-ryu/sider/h1-style-text-align-center-kalender-h1",
          now,
        ),
    },
    {
      sourceId: "jks-danmark",
      name: "Japan Karate Shoto Federation Danmark",
      type: "federation",
      federation: ["jks"],
      calendars: [
        {
          calendarUrl: "https://jkskarate.dk/index.php/kalender",
          loadEvents: () =>
            fetchYearListEvents(
              "https://jkskarate.dk/index.php/kalender",
              ownUserAgent,
            ),
        },
      ],
    },
    {
      sourceId: "shotokan-karate-akademi-jka",
      name: "Shotokan Karate Akademi JKA",
      zip: "2300",
      type: "club",
      federation: ["jka"],
      calendars: [
        {
          calendarUrl: "https://www.karate-akademi.dk/kalender/",
          loadEvents: () =>
            fetchYearListEvents("https://www.karate-akademi.dk/kalender/"),
        },
      ],
      classesUrl: "https://www.karate-akademi.dk/traeningstider/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.karate-akademi.dk/traeningstider/", now),
    },
    {
      sourceId: "helsingor-karate-do-kai",
      name: "Helsingør Karate-Do Kai",
      zip: "3000",
      type: "club",
      federation: ["jka", "dkarf"],
      websiteUrl: "https://www.helsingorkarate.dk/",
      calendars: [
        {
          calendarUrl: "https://www.helsingorkarate.dk/begivenheder/",
          loadEvents: () =>
            fetchYearListEvents("https://www.helsingorkarate.dk/begivenheder/"),
        },
      ],
      classesUrl: "https://www.helsingorkarate.dk/tr%C3%A6ning.html",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.helsingorkarate.dk/tr%C3%A6ning.html", now, {
          // "Børn/unge 9 år og op"; "Voksne" and "Børn under 15 år" pay apart
          ages: {
            voksne: { min: 15, max: null },
          },
        }),
    },
    {
      sourceId: "hokuto-kai",
      name: "Hokuto–Kai",
      zip: "2605",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.hokuto.dk/",
      classesUrl: "https://www.hokuto.dk/#hold",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.hokuto.dk/", now),
      calendars: [facebookCalendar("https://www.facebook.com/hokutokaiJKA")],
    },
    {
      sourceId: "nippon-karate-do-kai",
      name: "Nippon Karate-Do Kai",
      zip: "2720",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.nippon-karate.dk/",
      classesUrl: "https://www.nippon-karate.dk/index.php/traeningstider",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.nippon-karate.dk/index.php/traeningstider",
          now,
          {
            // "Mini (5-7 år)", "Børn (8-17 år)", "voksenholdet (til ca. 99 år)"
            ages: {
              mini: { min: 5, max: 7 },
              børn: { min: 8, max: 17 },
              voksne: { min: 18, max: null },
            },
          },
        ),
      calendars: [
        facebookCalendar("https://www.facebook.com/NipponKarateDoKai"),
      ],
    },
    {
      sourceId: "ringsted-shotokan-karate-do-kai-jka",
      name: "Ringsted Shotokan Karate-Do Kai JKA",
      zip: "4100",
      type: "club",
      federation: ["jka", "dkarf"],
      websiteUrl: "https://www.ringstedshotokan-jka.dk/",
      classesUrl: "https://www.ringstedshotokan-jka.dk/traeningstider/",
      // "Farvede bælter …", "Sortbælte træning"
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.ringstedshotokan-jka.dk/traeningstider/",
          now,
          {
            federation: "jka",
            // "Børnehold fra 7 år"; "unge over 15 år og voksne"
            ages: {
              børn: { min: 7, max: 14 },
              ungdom: { min: 15, max: 17 },
              voksne: { min: 18, max: null },
            },
          },
        ),
    },
    {
      sourceId: "hillerod-karate-do-kai",
      name: "Hillerød Karate Do-Kai",
      zip: "3400",
      type: "club",
      federation: ["jka", "dkarf"],
      websiteUrl: "https://xn--hillerdkarate-gnb.dk/",
      calendars: [
        {
          // Klubmodul
          calendarUrl: "https://xn--hillerdkarate-gnb.dk/cms/activity.aspx",
          loadEvents: (loadParams: LoadParams) =>
            fetchKlubModul("https://xn--hillerdkarate-gnb.dk/cms", loadParams),
        },
      ],
      classesUrl: "https://xn--hillerdkarate-gnb.dk/cms/TeamOverviewplan.aspx",
      loadClasses: ({ now }: { now: Date }) =>
        fetchKlubmodulClasses("https://xn--hillerdkarate-gnb.dk/cms/", now),
    },
    {
      sourceId: "odense-karate-do-ichiro-jka",
      name: "Odense Karate-Do Ichiro JKA",
      zip: "5000",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.odensesportscentrum.dk/klubber/karate",
      classesUrl:
        "https://www.odensesportscentrum.dk/klubber/karate#prov-gratis",
      // The rest of the page is the sports centre's opening hours; the
      // timetable is repeated for each breakpoint
      loadClasses: ({ now }: { now: Date }) =>
        fetch$("https://www.odensesportscentrum.dk/klubber/karate").then(($) =>
          renderClasses($(".traeningstider-section").first(), now),
        ),
    },
    {
      sourceId: "mujin-kai-shotokan-karate-do-kai",
      name: "Mujin-kai Shotokan Karate-Do Kai",
      zip: "2000",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.mujin-kai.dk/",
      classesUrl: "https://mujin-kai.dk/traening/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://mujin-kai.dk/traening/", now, {
          // Its fees: "Børn (8 -18 år)", "Unge og studerende (18 – 25 år)",
          // "Voksne (25+ år)"
          ages: {
            børn: { min: 8, max: 17 },
            voksne: { min: 18, max: null },
          },
        }),
      calendars: [facebookCalendar("https://www.facebook.com/mujinkaikarate")],
    },
    {
      sourceId: "shinken-karate-do-kai",
      name: "Shinken Karate-Do Kai",
      zip: "2400",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.shinken.dk/",
      calendars: [
        {
          calendarUrl: "https://www.shinken.dk/kalender/",
        },
      ],
      classesUrl: "https://www.shinken.dk/shinken/traeningstider/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.shinken.dk/shinken/traeningstider/", now, {
          // Its fees: "Børn (under 15 år)", "Voksen (over 15 år)"
          ages: {
            børn: { min: null, max: 14 },
            voksne: { min: 15, max: null },
          },
        }),
    },
    {
      sourceId: "copenhagen-budo-academy",
      name: "Copenhagen Budo Academy",
      zip: "2400",
      type: "club",
      // It hosts JKA's camps: "International JKA Bura Shihan Camp 2027"
      federation: ["jka"],
      websiteUrl: "https://budo-city.dk/",
      classesUrl: "https://budo-city.dk/",
      // The front page has offers, prices and the reception's hours besides
      // the timetable, which is the one "business hours" widget
      loadClasses: async ({ now }: { now: Date }) =>
        renderClasses(
          (await fetch$("https://budo-city.dk/"))(".qodef-qi-business-hours"),
          now,
          {
            // "Mini budo - børn 5, 6 og 7 år", "Begynder karate for børn (8 til
            // 12 år)", "Voksne begynder fra 13 år og op"
            ages: {
              mini: { min: 5, max: 7 },
              børn: { min: 8, max: 12 },
              voksne: { min: 13, max: null },
            },
          },
        ).map((c) => ({
          ...c,
          className: c.className.replace(/\s*-\s*åben for tilmelding$/i, ""),
        })),
      // Its members' sign-up site has its seminars and camps
      calendars: [
        {
          calendarUrl: "https://copenhagenbudoacademy.mento.club/calendar",
          loadEvents: (loadParams: LoadParams) =>
            fetchMentoclub(
              "https://copenhagenbudoacademy.mento.club",
              loadParams,
            ),
        },
      ],
    },
    {
      sourceId: "skanderborg-karate-akademi",
      name: "Skanderborg Karate Akademi",
      zip: "8660",
      type: "club",
      federation: ["jks", "dkarf"],
      websiteUrl: "https://www.skanderborgkarateakademi.dk/",
      classesUrl:
        "https://www.skanderborgkarateakademi.dk/klub/skanderborg-karate-akademi/holdtilmelding",
      // NinjaKidz is for 5-7 year olds, which its name doesn't say
      loadClasses: ({ now }: { now: Date }) =>
        fetchHoldsportClasses(
          "https://www.skanderborgkarateakademi.dk/",
          now,
        ).then((classes) =>
          classes.map((c) =>
            c.className === "NinjaKidz"
              ? { ...c, ...getAgeAndRankFromClassName("NinjaKidz 5-7 år") }
              : c,
          ),
        ),
      calendars: [
        {
          calendarUrl: "https://www.skanderborgkarateakademi.dk/",
          loadEvents: (loadParams: LoadParams) =>
            fetchHoldsportEvents(
              "https://www.skanderborgkarateakademi.dk/",
              loadParams,
            ).then((events) => events.filter((e) => e.event_type === 4)),
        },
      ],
    },
    {
      sourceId: "skanderborg-shotokan-karate",
      name: "Skanderborg Shotokan Karate",
      zip: "8660",
      type: "club",
      federation: ["skif", "dkarf"],
      websiteUrl: "https://skanderborgkarate.dk/",
      // Its training days and halls, without times, which it gives new
      // members and on Facebook
      classesUrl:
        "https://skanderborgkarate.dk/tr%C3%A6ning/#SektionHvorn%C3%A5rTr%C3%A6nerVi",
      calendars: [
        facebookCalendar(
          "https://www.facebook.com/Skanderborg-Shotokan-Karate-Klub-182616211764912",
        ),
      ],
    },
    {
      sourceId: "neko-ashi-dachi",
      name: "Neko Ashi Dachi",
      zip: "4340",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://undloesekickboxing.klub-modul.dk/default.aspx",
      // No calendar: undloese-sport.dk's is the whole sports association's,
      // with nothing for karate but its weekly class, and it ends in 2018
      classesUrl:
        "https://undloesekickboxing.klub-modul.dk/cms/TeamEnrollmentalt.aspx?TeamNameID=41",
      // A club with other sports too
      loadClasses: ({ now }: { now: Date }) =>
        fetchKlubmodulClasses(
          "https://undloesekickboxing.klub-modul.dk/cms/",
          now,
        ).then((classes) => classes.filter((c) => /karate/i.test(c.className))),
    },
    {
      sourceId: "karate-do-kyohan",
      name: "Karate-Do Kyohan",
      zip: "2750",
      type: "club",
      federation: ["skif"],
      websiteUrl: "https://karatedokyohan.dk/",
      classesUrl: "https://karatedokyohan.dk/vores-hold",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://karatedokyohan.dk/vores-hold", now),
    },
    {
      sourceId: "enso-shotokan-karate-dojo",
      name: "Enso Shotokan Karate Dojo",
      zip: "6261",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.facebook.com/profile.php?id=61571976262608",
      classesUrl:
        "https://www.facebook.com/permalink.php?story_fbid=pfbid0phd8Ed4AtedPhuiV8fsHFKywCC4i7cSgZaDvjQAxzNWM8GBPfF5WaH1qnCqkdBP1l&id=61571976262608",
    },
    {
      sourceId: "hoyo-karate-do-kai",
      name: "Hoyo Karate-Do Kai",
      zip: "8700",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://www.hoyokarate-horsens.dk/",
      // The schedule is in the footer, its times unnamed: "Tirsdag:
      // 18:15-21:00"
      classesUrl: "https://www.hoyokarate-horsens.dk/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.hoyokarate-horsens.dk/", now, {
          unnamed: "Træning",
        }),
    },
    {
      sourceId: "gilleleje-karate",
      name: "Gilleleje Karate Klub",
      zip: "3250",
      type: "club",
      federation: ["jks", "dkarf"],
      calendars: [
        {
          calendarUrl:
            "https://www.gilleleje-karate.dk/klub/gilleleje-karate-klub/sider/h1-style-text-align-center-kalender-h1",
          loadEvents: (loadParams: LoadParams) =>
            fetchHoldsportEvents(
              "https://www.gilleleje-karate.dk/klub/gilleleje-karate-klub/sider/h1-style-text-align-center-kalender-h1",
              loadParams,
            ).then((events) => events.filter((e) => e.color !== "#06fb00")),
        },
      ],
      classesUrl:
        "https://www.gilleleje-karate.dk/klub/gilleleje-karate-klub/sider/h1-style-text-align-center-kalender-h1",
      // Training is the club's own activity type, in green
      loadClasses: ({ now }: { now: Date }) =>
        fetchHoldsportClasses(
          "https://www.gilleleje-karate.dk/klub/gilleleje-karate-klub/sider/h1-style-text-align-center-kalender-h1",
          now,
          {
            trainingColors: ["#06fb00"],
            monGrades: false,
          },
        ),
    },
    {
      sourceId: "ashihara-karate-kobenhavn",
      name: "Ashihara Karate København",
      zip: "1620",
      type: "club",
      federation: ["dao", "dgi"],
      classesUrl:
        "https://www.ak-kbh.dk/klub/ashihara-karate-kobenhavn/sider/holdplan",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.ak-kbh.dk/klub/ashihara-karate-kobenhavn/sider/holdplan",
          now,
          {
            // "Børnehold 6-9 år", "Juniorhold 10-14 år"; the adults are older
            ages: {
              børn: { min: 6, max: 9 },
              junior: { min: 10, max: 14 },
              voksne: { min: 15, max: null },
            },
          },
        ),
      calendars: [
        {
          calendarUrl:
            "https://www.ak-kbh.dk/klub/ashihara-karate-kobenhavn/sider/aktiviteter",
          loadEvents: (loadParams: LoadParams) =>
            fetchHoldsportEvents(
              "https://www.ak-kbh.dk/klub/ashihara-karate-kobenhavn/sider/aktiviteter",
              loadParams,
            ).then((events) =>
              events
                .filter((e) => e.event_type !== 9)
                .map((e) => {
                  let title = e.title;
                  let location = e.location;
                  if (!location && e.title.includes("Randers karateskole")) {
                    location = "Randers Karate Skole";
                    title = title.replace("Randers karateskole", "").trim();
                  }
                  if (!location && e.title.includes("i Randers")) {
                    location = "Randers Karate Skole";
                    title = title.replace("i Randers", "").trim();
                  }

                  return { ...e, title, location };
                }),
            ),
        },
      ],
    },
    {
      sourceId: "ashihara-karate-aarhus",
      name: "Ashihara Karate Aarhus",
      zip: "8260",
      type: "club",
      federation: ["dao", "dif"],
      websiteUrl: "https://aarhus.ashihara.dk/",
      calendars: [
        {
          calendarUrl: "https://aarhus.ashihara.dk/kalender/",
          loadEvents: () =>
            fetchYearListEvents("https://aarhus.ashihara.dk/kalender/"),
        },
      ],
      classesUrl: "https://aarhus.ashihara.dk/traening-og-hold/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://aarhus.ashihara.dk/traening-og-hold/", now, {
          // "Børnehold 6-10 år", "Juniorhold 11-14 år"
          ages: {
            børn: { min: 6, max: 10 },
            junior: { min: 11, max: 14 },
          },
        }),
    },
    {
      sourceId: "ashihara-karate-frederiksberg",
      name: "Ashihara Karate Frederiksberg",
      zip: "2000",
      type: "club",
      federation: ["dao"],
      websiteUrl: "https://www.ashihara-frederiksberg.dk/",
      calendars: [
        {
          calendarUrl:
            "https://ashiharafrederiksberg.klub-modul.dk/cms/Activity.aspx",
          loadEvents: (loadParams: LoadParams) =>
            fetchKlubModul(
              "https://ashiharafrederiksberg.klub-modul.dk/cms",
              loadParams,
            ),
        },
      ],
      classesUrl: "https://www.ashihara-frederiksberg.dk/tr%C3%A6ning",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.ashihara-frederiksberg.dk/tr%C3%A6ning",
          now,
          {
            // Its teams: "Børnehold, 6-10 årige", "Junior Begynder 10-15 År";
            // "Unge fra ca. 15 år og voksne" start on the adults' team
            ages: {
              børn: { min: 6, max: 10 },
              junior: { min: 10, max: 15 },
              voksne: { min: 15, max: null },
            },
          },
        ),
    },
    {
      sourceId: "ashihara-karate-grenaa",
      name: "Ashihara Karate Grenaa",
      zip: "8500",
      type: "club",
      federation: ["dao"],
      websiteUrl: "https://www.ashiharakarategrenaa.dk/",
      calendars: [
        facebookCalendar(
          "https://www.facebook.com/profile.php?id=61555127575656",
        ),
      ],
    },
    // Dansk Karate Organisation's two schools, kyokushin and kudo, with a
    // timetable each on the organisation's site
    {
      sourceId: "budo-karate-skole",
      name: "Budo Karate Skole",
      zip: "2100",
      type: "club",
      federation: ["dko"],
      websiteUrl: "https://karate.dk/",
      classesUrl:
        "https://karate.dk/da/floating_box_training_times?id=Budo%20Karate%20Skole&day=0",
      loadClasses: async ({ now }: { now: Date }) =>
        parseOrganizationSchedule(
          await fetchText(
            "https://karate.dk/da/floating_box_training_times?id=Budo%20Karate%20Skole&day=0",
          ),
          now,
        ),
    },
    {
      sourceId: "tollose-karate-skole",
      name: "Tølløse Karate Skole",
      zip: "4340",
      type: "club",
      federation: ["dko"],
      websiteUrl: "https://karate.dk/",
      classesUrl:
        "https://karate.dk/da/floating_box_training_times?id=T%C3%B8ll%C3%B8se%20Karate%20Skole&day=0",
      loadClasses: async ({ now }: { now: Date }) =>
        parseOrganizationSchedule(
          await fetchText(
            "https://karate.dk/da/floating_box_training_times?id=T%C3%B8ll%C3%B8se%20Karate%20Skole&day=0",
          ),
          now,
        ),
    },
    {
      sourceId: "nyborg-karateklub",
      name: "Nyborg Karateklub - To Sei Kai",
      zip: "5800",
      type: "club",
      federation: ["dkko"],
      websiteUrl: "https://www.nyborgkarateklub.dk/",
      classesUrl: "https://www.nyborgkarateklub.dk/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.nyborgkarateklub.dk/", now),
    },
    {
      sourceId: "viborg-karate-skole",
      name: "Viborg Karate Skole",
      zip: "8800",
      type: "club",
      // On DKarF's list of member clubs for 2026 and IOGKF Danmark's map of
      // dojos
      federation: ["iogkf", "dkarf", "dai"],
      websiteUrl: "https://sabaki.dk/",
      // Its times are in team cards whose lines run together on the front
      // page, so from each team's page, where a card labels them ("Dage &
      // tider") under the team's name. Its Kobudo and individual training
      // have no fixed times
      classesUrl: "https://sabaki.dk/#hold",
      loadClasses: async ({ now }: { now: Date }) =>
        (
          await Promise.all(
            ["born-juniorer", "konkurrenceholdet"].map((team) =>
              fetchClasses(`https://sabaki.dk/hold/${team}/`, now),
            ),
          )
        ).flat(),
    },
    {
      sourceId: "ten-chi-jin-kampkunst-akademi",
      name: "Ten Chi Jin Kampkunst Akademi",
      zip: "8270",
      type: "club",
      // Its Holdsport site names no federation; its calendar page lists only
      // holidays and its own gradings
      websiteUrl: "https://www.karate-klubben.dk/",
      classesUrl: "https://www.karate-klubben.dk/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.karate-klubben.dk/", now),
    },
    {
      sourceId: "lyngby-karate-klub",
      name: "Lyngby Karate Klub",
      zip: "2800",
      type: "club",
      // Shotokan, in Shotogakusha's training community, which names no
      // federation
      websiteUrl: "https://www.lyngbykarate.dk/",
      classesUrl: "https://www.lyngbykarate.dk/hold",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.lyngbykarate.dk/hold", now),
      calendars: [
        {
          // Its coming and past events, each with its date in numbers under
          // it: "Liv i Lyngby" > "Lørdag den 5/9-2026 fra 10-17"
          calendarUrl: "https://www.lyngbykarate.dk/aktiviteter",
          loadEvents: () =>
            fetchYearListEvents("https://www.lyngbykarate.dk/aktiviteter"),
        },
      ],
    },
    {
      sourceId: "ronne-shotokan-karate-do-kai-jka",
      name: "Rønne Shotokan Karate Do Kai JKA",
      zip: "3700",
      type: "club",
      federation: ["jka"],
      websiteUrl: "https://karatebornholm.dk/",
      classesUrl: "https://karatebornholm.dk/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://karatebornholm.dk/", now, { federation: "jka" }),
    },
    {
      sourceId: "fredericia-karate",
      name: "Fredericia Karate",
      zip: "7000",
      type: "club",
      // Okinawa Goju Ryu, with no federation named on its site; IOGKF's map of
      // dojos has it
      federation: ["iogkf"],
      websiteUrl: "https://www.fredericia-karate.dk/",
      classesUrl: "https://www.fredericia-karate.dk/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.fredericia-karate.dk/", now),
    },
    {
      sourceId: "shin-gi-tai-karate-galten-skovby",
      name: "Shin Gi Tai Karate Galten-Skovby",
      zip: "8464",
      type: "club",
      // Wado Ryu, with no federation named on its site. A grid for each team,
      // of its weeks and a time under each day; its events page is empty
      websiteUrl: "https://www.galten-skovby-karate.dk/",
      classesUrl:
        "https://www.galten-skovby-karate.dk/Hold-og-tr%C3%A6ningstider-s567.html",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "https://www.galten-skovby-karate.dk/Hold-og-tr%C3%A6ningstider-s567.html",
          now,
        ),
    },
    {
      sourceId: "shin-gi-tai-kampkunst-center",
      name: "Shin Gi Tai Kampkunst Center",
      zip: "9400",
      type: "club",
      // Nørresundby, with no style or federation named on its site, which
      // has no calendar; its newest activity plan is from spring 2024. Its
      // Facebook page's events stop in 2019
      websiteUrl: "https://www.karate-aalborg.dk/",
      classesUrl: "https://www.karate-aalborg.dk/hold/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses("https://www.karate-aalborg.dk/hold/", now),
      calendars: [
        facebookCalendar("https://www.facebook.com/shingitaikaratecenter/"),
      ],
    },
    {
      sourceId: "shoshin-karate-holbaek",
      name: "Shoshin Karate Holbæk",
      zip: "4300",
      type: "club",
      // Shotokan, founded in June 2026; its members went to WUKF's world
      // championships, but it names no federation. Its timetables are Zyro
      // embeds: this year's plan in text, and the one from January 2027 a
      // picture of the week in SVG. Until the new year this year's, then the
      // picture while there is one
      websiteUrl: "https://shoshinkarate.dk/",
      classesUrl: "https://shoshinkarate.dk/traeningstider",
      loadClasses: ({ now }: { now: Date }) =>
        fetch$("https://shoshinkarate.dk/traeningstider").then(($) => {
          fillEmbeds($);
          const week = $('svg[aria-label^="Ugeskema"]');
          if (now < new TZDate(2027, 0, 1, "Europe/Copenhagen")) week.remove();
          else if (week.length) return renderClasses(week, now);
          return renderClasses($("body"), now);
        }),
    },
    {
      sourceId: "amager-budo-genseiryu-karate-klub",
      name: "Amager Budo & Genseiryu Karate Klub",
      zip: "2300", // Frankrigsgade 35, by Amager Bad
      type: "club",
      // Genseiryu; it names no federation. Only a Facebook page, without its
      // times
      websiteUrl: "https://www.facebook.com/profile.php?id=107325528939240",
      calendars: [
        facebookCalendar(
          "https://www.facebook.com/profile.php?id=107325528939240",
        ),
      ],
    },
    {
      sourceId: "karateklubben-shuri-ryu-oeland",
      name: "Karateklubben Shuri-ryu Øland",
      zip: "9460", // Øland, by Brovst
      type: "club",
      // On Okinawan Shuri-ryu Danmark's list of member clubs. Only a Facebook
      // page, without its times; its events include its Shuri Cup
      federation: ["shuri-ryu"],
      websiteUrl: "https://www.facebook.com/shuriryuoeland",
      calendars: [facebookCalendar("https://www.facebook.com/shuriryuoeland")],
    },
    {
      sourceId: "saeby-karate-klub",
      name: "Sæby Karate Klub",
      // Brorsonsvej 1
      zip: "9300",
      type: "club",
      // On SKIF's list of clubs in Jylland. Karate is a part of Sæby Judo- &
      // Karateklub
      federation: ["skif"],
      websiteUrl: "https://saeby-judo.dk/",
      classesUrl: "https://saeby-judo.dk/karate/",
      // The page's own list of times, not the prices beside it or the footer,
      // which has judo's times too
      loadClasses: ({ now }: { now: Date }) =>
        fetch$("https://saeby-judo.dk/karate/").then(($) =>
          renderClasses(
            $('.usn_cmp_datalist:has(.list-title:contains("Træningstider"))'),
            now,
            { federation: "skif" },
          ),
        ),
    },
    {
      sourceId: "skif-danmark",
      name: "SKIF Danmark",
      type: "federation",
      federation: ["skif"],
      websiteUrl: "https://www.skif.dk/",
      calendars: [
        {
          calendarUrl: "https://www.skif.dk/calendar.asp",
          loadEvents: () =>
            fetchYearListEvents("https://www.skif.dk/calendar.asp"),
        },
      ],
    },
    {
      sourceId: "dansk-karate-forbund",
      name: "Dansk Karate Forbund",
      type: "federation",
      federation: ["dkarf"],
      websiteUrl: "https://www.danskkarateforbund.dk/",
      calendars: [
        {
          calendarUrl: "https://www.danskkarateforbund.dk/calendar.asp",
          loadEvents: () =>
            fetchYearListEvents(
              "https://www.danskkarateforbund.dk/calendar.asp",
            ),
        },
      ],
    },
    {
      sourceId: "dansk-ashihara-organisation",
      name: "Dansk Ashihara Organisation",
      type: "federation",
      federation: ["dao"],
      websiteUrl: "https://ashihara.dk/",
      calendars: [
        {
          calendarUrl: "https://ashihara.dk/kalender/",
          loadEvents: () =>
            fetchYearListEvents("https://ashihara.dk/kalender/"),
        },
      ],
    },
    {
      sourceId: "ashihara-karate-ebeltoft",
      name: "Ashihara Karate Ebeltoft",
      zip: "8400",
      type: "club",
      federation: ["dao"],
      // Its own domain is parked, so its page on DAO's site
      websiteUrl: "https://ashihara.dk/klubber-i-dao/ebeltoft/",
    },
    {
      sourceId: "ashihara-karate-toftlund",
      name: "Ashihara Karate Toftlund",
      zip: "6520",
      type: "club",
      federation: ["dao"],
      // On DAO's list of towns with a club "idag", though its page there is
      // empty and it has no site found
      websiteUrl: "https://ashihara.dk/klubber-i-dao/toftlund/",
    },
    {
      sourceId: "ashihara-karate-gentofte",
      name: "Ashihara Karate Gentofte",
      zip: "2820",
      type: "club",
      federation: ["dao"],
      // Only a page on DAO's site, with its days but not its times
      websiteUrl: "https://ashihara.dk/klubber-i-dao/gentofte/",
    },
    {
      sourceId: "hobro-kampsport",
      name: "Hobro Kampsport",
      zip: "9500",
      type: "club",
      federation: ["dao"],
      // Only a page on DAO's site
      websiteUrl: "https://ashihara.dk/klubber-i-dao/hobro/",
    },
    {
      sourceId: "ashihara-karate-osterbro",
      name: "Ashihara Karate Østerbro",
      zip: "2100",
      type: "club",
      federation: ["dao"],
      // Only a page on DAO's site
      websiteUrl: "https://ashihara.dk/klubber-i-dao/osterbro/",
    },
    {
      sourceId: "randers-karate-skole",
      name: "Randers Karate Skole",
      zip: "8900",
      type: "club",
      federation: ["dao"],
      websiteUrl: "http://randerskarateskole.dk/",
      classesUrl: "http://randerskarateskole.dk/om-rks/traeningstider/",
      loadClasses: ({ now }: { now: Date }) =>
        fetchClasses(
          "http://randerskarateskole.dk/om-rks/traeningstider/",
          now,
          {
            // "Børn- og juniorhold er fra 8 - 14 år", "Voksenhold er fra 15 år
            // og op"
            ages: {
              børn: { min: 8, max: 14 },
              junior: { min: 8, max: 14 },
              voksne: { min: 15, max: null },
            },
          },
        ),
      calendars: [
        facebookCalendar("https://www.facebook.com/randerskarateskole"),
      ],
    },
    {
      sourceId: "viborg-kampsport",
      name: "Ashihara Karate Viborg",
      zip: "8800",
      type: "club",
      federation: ["dao"],
      websiteUrl: "https://www.viborgkampsport.dk/",
      classesUrl: "https://www.viborgkampsport.dk/hold",
      calendars: [
        {
          calendarUrl: "https://www.viborgkampsport.dk/kalender",
          loadEvents: async () =>
            parseViborgKampsportEvents(
              await fetchText("https://www.viborgkampsport.dk/kalender"),
              "https://www.viborgkampsport.dk/",
            ),
        },
      ],
      // Each team has its own page; the junior and adult pages don't name
      // their times, and the kids' page names only the level
      loadClasses: ({ now }: { now: Date }) =>
        Promise.all(
          (
            [
              ["boern", "Børnehold"],
              ["juniorer", "Juniorhold"],
              ["voksne", "Voksenhold"],
            ] as const
          ).map(([page, team]) =>
            fetchClasses(`https://www.viborgkampsport.dk/hold/${page}/`, now, {
              unnamed: team,
            }).then((classes) =>
              classes.map((c) => {
                const className =
                  c.className === team ? team : `${team}, ${c.className}`;
                return {
                  ...c,
                  className,
                  rankRange: getAgeAndRankFromClassName(className).rankRange,
                };
              }),
            ),
          ),
        ).then((classes) => classes.flat()),
    },
    {
      sourceId: "kumite-technology",
      name: "Kumite Technology",
      type: "platform",
      calendars: [
        {
          calendarUrl:
            "https://kumitetechnology.com/en/tournament/?countryCode=DK",
          loadEvents: async ({
            cotemporality,
          }: {
            cotemporality: "past" | "future";
          }) => {
            const response = await fetch(
              "https://kumitetechnology.com/api/graphql",
              {
                headers: { "content-type": "application/json" },
                body: `{"query":"query Events {\\n  events(filter: {address: {countryCode: {_eq: \\"DK\\"}}}, futureEvents: ${cotemporality === "future" ? "true" : "false"} ) {\\n    edges {\\n      node {\\n        id\\n        entityId\\n info        name\\n        website\\n        date\\n        type\\n        cover\\n        isActivated\\n        discipline\\n#        categories {          id          name        }\\n#        registration {          registrationStartDate          registrationEndDate        }\\n        address {\\n          fullAddress\\n          countryCode\\n          region\\n          city\\n          country {\\n            name\\n            code\\n          }\\n        }\\n      }\\n    }\\n  }\\n}","operationName":"Events"}`,
                method: "POST",
              },
            ).then((r) => r.json() as Promise<KumiteTechnologyEventsResponse>);

            return response.data.events.edges.map((edge) => {
              const node = edge.node;
              const dateParts = (
                node.date as unknown as `${number}-${number}-${number}`
              )
                .split(/[-T:]/)
                .map(Number);

              const extra: { federation?: string[] } = {};
              const info$ = node.info && cheerio.load(node.info);
              if (info$) {
                const infoText = info$.text();

                if (infoText.includes("alle er velkomne")) {
                  extra.federation = ["*"];
                }
                if (infoText.includes("a tournament for everyone")) {
                  extra.federation = ["*"];
                }
              }

              return {
                ...node,
                ...extra,
                date: new TZDate(
                  dateParts[0],
                  dateParts[1] - 1,
                  dateParts[2],
                  "Europe/Copenhagen",
                ),
              };
            });
          },
        },
      ],
    },
    {
      sourceId: "fight-collective",
      name: "Fight Collective",
      type: "organization",
      federation: ["*"],
      calendars: [
        {
          calendarUrl: "https://fightcollective.dk/events",
          loadEvents: async ({ cotemporality }: LoadParams) =>
            fetchJson<FightCollectiveEvent[]>(
              cotemporality === "future"
                ? "https://fight-collective-bot-production.up.railway.app/api/events"
                : "https://fight-collective-bot-production.up.railway.app/api/events/past",
            ).then((events) =>
              events.map((e) => {
                // In Danish time: "2026-12-11", "17:00 - 19:00". Without an
                // end_date, an end before the start is on a day not given: a
                // retreat's "18:00 - 13:00"
                const [startTime, endTime] = e.time.split(" - ");
                const start = danishTime(`${e.date} ${startTime}`);
                const end =
                  endTime && danishTime(`${e.end_date ?? e.date} ${endTime}`);
                return {
                  ...e,
                  title: e.name,
                  start,
                  end: end && end > start ? end : undefined,
                  url: `https://fightcollective.dk/events/${e.slug}`,
                };
              }),
            ),
        },
      ],
    },
    ...dkuSources,
    ...dkarfSources,
    ...iogkfSources,
    ...wkbSources,
  ] as const
).toSorted((a, b) => a.name.localeCompare(b.name));

// A source's calendars: its links to them, and how to load the events of
// those it can
export const sourceCalendars = (source: object) =>
  ("calendars" in source ? source.calendars : []) as readonly {
    calendarUrl: string;
    loadEvents?: unknown;
  }[];

export const ignoredFederations = ["*", "dif", "dai", "dgi", "dkc"];
export const federations = eventsSources
  .flatMap((e) => ("federation" in e ? e.federation : []))
  .filter((f) => f !== "*")
  .filter((f, i, arr) => arr.indexOf(f) === i)
  .filter((f) => !ignoredFederations.includes(f));
export type FederationSlug = (typeof federations)[number];
export const clubs = eventsSources
  .filter((e) => e.type === "club")
  .filter((c, i, arr) => arr.indexOf(c) === i)
  // @ts-expect-error TypeScript can't infer the type after omitting properties
  .map((c) => omit(c, ["loadClasses", "calendars"]) as typeof c);
export const clubSlugs = clubs.map((c) => c.sourceId);
export type ClubSlug = (typeof clubSlugs)[number];
