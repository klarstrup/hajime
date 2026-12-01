import { tz } from "@date-fns/tz";
import { endOfDay } from "date-fns";
import type { LoadParams } from "../../sources/sourceTypes";
import {
  fetch$,
  fetchClasses,
  fetchHoldsportClasses,
  fetchHoldsportEvents,
  fetchIcsEvents,
  fetchKlubModul,
  fetchKlubmodulClasses,
  fetchMentoclub,
  fetchText,
} from "../../sources/sourceUtils";
import {
  getAgeAndRankFromClassName,
  getRankRangeFromBeltColors,
  jkaRanks,
  jksRanks,
  renderClasses,
  skifRanks,
} from "../../utils";

export const dkarfSources = [
  {
    sourceId: "tokon-hjorring-karate",
    name: "TOKON Hjørring Karate",
    zip: "9760", // Vrå
    type: "club",
    federation: ["dkarf"],
    classesUrl: "https://tokon.mento.club/traening/traeningstider", // http://tokon.dk/
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://tokon.mento.club/traening/traeningstider", now),
  },
  {
    sourceId: "ishoj-karate-klub",
    name: "Ishøj Karate Klub",
    zip: "2635",
    type: "club",
    federation: ["dkarf"],
    classesUrl: "https://www.ishojkarateklub.dk/side.asp?ID=29822",
    // Each team has a page of its own, linked from the list: "Børn Grp. 1 >"
    loadClasses: ({ now }: { now: Date }) =>
      fetch$("https://www.ishojkarateklub.dk/side.asp?ID=29822").then(($) => {
        const teams = new Map(
          $("a")
            .toArray()
            .map((a) => [$(a).attr("href"), $(a).text().trim()] as const)
            .filter(
              (link): link is [string, string] =>
                !!link[0] && link[1].endsWith(">") && !/aflyst/i.test(link[1]),
            ),
        );
        return Promise.all(
          [...teams].map(([href, team]) =>
            fetchClasses(
              new URL(href, "https://www.ishojkarateklub.dk/"),
              now,
              { className: team.replace(/\s*>$/, "") },
            ),
          ),
        ).then((classes) => classes.flat());
      }),
    calendarUrl: "https://www.ishojkarateklub.dk/calendar.asp", // klubnet
  },
  {
    sourceId: "ikast-karate-klub-kaigan",
    name: "Ikast Karate Klub Kaigan",
    zip: "7430",
    type: "club",
    federation: ["dkarf", "dif"],
    classesUrl: "https://kaigankarate.net/index.php?id=default",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://kaigankarate.net/index.php?id=default", now),
    calendarUrl: "https://kaigankarate.net/info.php",
  },
  {
    sourceId: "horsholm-karateklub",
    name: "Hørsholm Karateklub",
    zip: "2970",
    type: "club",
    federation: ["jks", "dkarf", "dif"],
    calendarUrl: "https://horsholmkarate.dk/kalender.html",
    classesUrl: "https://horsholmkarate.dk/klubben/tr%25c3%25a6ningstider.html",
    // Without a grade of its own, a class can name belts: "Øvede – sortbælter"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://horsholmkarate.dk/klubben/tr%25c3%25a6ningstider.html",
        now,
      ).then((classes) =>
        classes.map((c) => ({
          ...c,
          rankRange:
            (!/kyu|dan/i.test(c.className) &&
              getRankRangeFromBeltColors(c.className, jksRanks)) ||
            c.rankRange,
        })),
      ),
  },
  {
    sourceId: "juelsminde-shotokan-karate-do-kai",
    name: "Juelsminde Shotokan Karate Do-Kai",
    zip: "7150",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    classesUrl: "https://www.juelsmindekarate.dk/traeningstider/",
    // The times have been "gældende fra 2/9-2019" for years
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.juelsmindekarate.dk/traeningstider/", now),
  },
  {
    sourceId: "itosu-kai-karate-dragor",
    name: "Itosu-Kai Karate Dragør",
    zip: "2791",
    type: "club",
    federation: ["dkarf", "dif"],
    classesUrl: "https://itosukaidragoer.dk/hold-traenerplan-og-kontingent",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://itosukaidragoer.dk/cms/", now),
    calendarUrl: "https://itosukaidragoer.dk/cms/activity.aspx",
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://itosukaidragoer.dk/cms/", loadParams),
  },
  {
    sourceId: "struer-karate-klub",
    name: "Struer Karate Klub",
    zip: "7600",
    type: "club",
    federation: ["jks", "dkarf", "dif"],
    classesUrl:
      "https://www.struerkarate.dk/index.php/klub-info/traeningstider",
    calendarUrl: "https://www.struerkarate.dk/index.php/kalender",
  },
  {
    sourceId: "bushi-karate-kalender",
    name: "Bushi Karate",
    zip: "3200",
    type: "club",
    federation: ["jks", "dkarf"],
    calendarUrl: "https://www.bushi.dk/kalender--events/kalender",
    classesUrl: "https://www.bushi.dk/om-bushi/traeningstider",
    // Times not in use are listed too: "Pause", "Karabata - … - Ikke aktivt",
    // "Familiehold … - Start januar 2027". A budo club: the jiu-jitsu classes
    // aren't karate
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.bushi.dk/om-bushi/traeningstider", now).then(
        (classes) =>
          classes
            .filter(
              (c) =>
                !/^pause$|ikke aktivt|\bstart \p{L}+ \d{4}\b|jiu-jitsu/iu.test(
                  c.className,
                ),
            )
            .map((c) => ({
              ...c,
              rankRange:
                getRankRangeFromBeltColors(c.className, jksRanks) ??
                c.rankRange,
            })),
      ),
    loadEvents: () =>
      fetchIcsEvents(
        "https://calendar.google.com/calendar/ical/890f871f68c1185a2c3eb0c2f7ce3c52fd4724be39afae0c1f2f5f598e051548%40group.calendar.google.com/public/basic.ics",
      ).then((events) =>
        events.filter((e) => !e.summary.includes("X-Mas Cup")),
      ),
  },
  {
    sourceId: "bushi-karate-events",
    name: "Bushi Karate",
    zip: "3200",
    type: "club",
    federation: ["jks", "dkarf"],
    calendarUrl: "https://www.bushi.dk/kalender--events/events",
    loadEvents: async ({ cotemporality }: LoadParams) => {
      if (!process.env.VERCEL) return [];

      if (cotemporality === "past") return [];

      const bushi$ = await fetch$(
        "https://www.bushi.dk/kalender--events/events",
      );

      const events = bushi$("[data-event-card]")
        .map((_, el) => {
          const $el = bushi$(el);

          const startDateString =
            $el.find("time[datetime]").attr("datetime") || "";
          const startTimeString =
            $el.find(".time .from").text().trim() ||
            $el.find(".time").text().trim() ||
            "";

          const isAllDay =
            startTimeString === "All day" || startTimeString === "Hele dagen";

          const startDate = isAllDay
            ? new Date(`${startDateString}T00:00`)
            : new Date(`${startDateString}T${startTimeString}`);

          const endTimeString = $el.find(".time .to").text().trim() || "";

          const endDateDay = $el.find("time .to .day").text().trim() || "";
          const endDateMonthText = $el.find("time .to .month").text().trim();
          // map text month to number
          const months = [
            "Jan",
            "Feb",
            "Mar",
            "Apr",
            "May",
            "Jun",
            "Jul",
            "Aug",
            "Sep",
            "Oct",
            "Nov",
            "Dec",
          ];
          const endDateMonth =
            (endDateMonthText &&
              (months.indexOf(endDateMonthText) + 1)
                .toString()
                .padStart(2, "0")) ||
            (startDate.getMonth() + 1).toString().padStart(2, "0");

          const endDateTimeString = `${startDateString
            .split("-")
            .map((part, index) =>
              index === 0
                ? part
                : index === 1 && endDateMonth
                  ? endDateMonth.padStart(2, "0")
                  : index === 2 && endDateDay
                    ? endDateDay.padStart(2, "0")
                    : part,
            )
            .join("-")}T${endTimeString}`;

          const endDate = isAllDay
            ? endOfDay(startDate, { in: tz("Europe/Copenhagen") })
            : new Date(endDateTimeString);

          return {
            title: $el.find("h2").text().trim(),
            url:
              `https://www.bushi.dk/${$el.find("a").attr("href")}` || undefined,
            start: startDate,
            end: endDate,
            location: $el.find(".location").text().trim() || undefined,
          };
        })
        .toArray()
        .filter((e) => !e.title.includes("X-Mas Cup"));

      return events;
    },
  },
  {
    sourceId: "shobu-ippon-denmark",
    name: "Shobu Ippon Denmark",
    type: "federation",
    federation: ["dkarf"],
    calendarUrl: "https://shobuippondanmark.dk/?post_type=tribe_events",
    loadEvents: ({ cotemporality }: LoadParams) =>
      fetchIcsEvents(
        `https://shobuippondanmark.dk/?post_type=tribe_events&eventDisplay=list${cotemporality === "past" ? "&tribe_event_display=past" : ""}&ical=1`,
      ),
  },
  {
    sourceId: "budokan-solrod",
    type: "club",
    name: "Budokan Karate Solrød",
    zip: "2680",
    federation: ["jka", "dkc", "dkarf"],
    classesUrl: "https://www.budokan-solrod.dk/traening/",
    // The plan's page moves every half year ("holdplan-2026-2-halvaar"), so
    // it's followed from the menu. Each class ends with its instructors in
    // brackets: "6-3. kyu (Gitte, Kenny, Benjamin)". Without grades of its
    // own, a class can name belts: "for alle farvede bælter"
    loadClasses: ({ now }: { now: Date }) =>
      fetch$("https://www.budokan-solrod.dk/traening/")
        .then(($) => {
          const plan = $("a")
            .filter((_, a) => /^holdplan/i.test($(a).text().trim()))
            .attr("href");
          if (!plan) throw new Error("No Holdplan link in the menu");
          return fetchClasses(plan, now);
        })
        .then((classes) =>
          classes.map((c) => {
            const [, className, names] =
              /^(.*?)\s*\(([^()]+)\)$/.exec(c.className) ?? [];
            const anyGrade = c.rankRange.min === -10.5 && !c.rankRange.max;
            return {
              ...c,
              ...(names && {
                className,
                instructors: names.split(/\s*,\s*|\s+og\s+/),
              }),
              rankRange:
                (anyGrade &&
                  getRankRangeFromBeltColors(c.className, jkaRanks)) ||
                c.rankRange,
            };
          }),
        ),
    calendarUrl: "https://www.budokan-solrod.dk/events/",
    loadEvents: ({ cotemporality }: LoadParams) =>
      fetchIcsEvents(
        `https://www.budokan-solrod.dk/events/?post_type=tribe_events&eventDisplay=list${cotemporality === "past" ? "&tribe_event_display=past" : ""}&ical=1`,
      ),
  },
  {
    sourceId: "budokan-solrod-mentoclub",
    type: "club",
    name: "Budokan Karate Solrød",
    zip: "2680",
    federation: ["dkarf", "jka", "dkc"],
    calendarUrl: "https://budokankaratesolroed.mento.club/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://budokankaratesolroed.mento.club", loadParams),
  },
  {
    sourceId: "sportskarate-dk",
    name: "Sportskarate.dk",
    zip: "9000",
    type: "club",
    federation: ["dkarf"],
    classesUrl: "https://sportskarate.dk/cms/TeamOverviewplan.aspx#schematic",
    // Trial bookings ("Prøvetræning") run alongside the regular classes
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://sportskarate.dk/cms/", now).then(
        (classes) => classes.filter((c) => c.className !== "Prøvetræning"),
      ),
    calendarUrl: "https://sportskarate.dk/cms/Activity.aspx",
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://sportskarate.dk/cms/", loadParams).then(
        (events) => events.filter((e) => !e?.title.includes("Bestilling")),
      ),
  },
  {
    sourceId: "karate-do-gentofte",
    name: "Karate-Do Gentofte",
    zip: "2900",
    type: "club",
    federation: ["dkarf", "ijka"],
    classesUrl: "https://karate-do-gentofte.dk/traeningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://karate-do-gentofte.dk/traeningstider", now),
    calendarUrl: "https://karate-do-gentofte.dk/cms/Activity.aspx",
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://karate-do-gentofte.dk/cms/", loadParams),
  },
  {
    sourceId: "herlev-karateklub",
    name: "Herlev Karateklub",
    zip: "2730",
    type: "club",
    federation: ["ijka", "jks"],
    websiteUrl: "https://hkk.dk/da/",
    classesUrl: "https://hkk.dk/da/?page_id=53",
    // ShoNi's name only says it trains towards black belt; the page says it's
    // from 3. kyu
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://hkk.dk/da/?page_id=53", now, {
        monGrades: false,
      }).then((classes) =>
        classes.map((c) => ({
          ...c,
          rankRange: c.className.startsWith("ShoNi")
            ? { min: -3, max: null }
            : (getRankRangeFromBeltColors(c.className, jksRanks) ??
              c.rankRange),
        })),
      ),
  },
  {
    sourceId: "gentofte-shotokan-karate-do-kai",
    name: "Gentofte Shotokan Karate-Do Kai",
    zip: "2920",
    type: "club",
    federation: ["hdki", "dkarf"],
    classesUrl: "https://gentoftekarate.dk/cms/TeamOverviewplan.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://gentoftekarate.dk/cms/", now),
    calendarUrl: "https://gentoftekarate.dk/cms/Activity.aspx",
    /* // They don't do public events, no reason to fetch them
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://gentoftekarate.dk/cms/", loadParams),
    */
  },
  {
    sourceId: "osterbro-shotokan-karate",
    name: "Østerbro Shotokan Karate",
    zip: "2100",
    type: "club",
    federation: ["dkarf", "skif"],
    calendarUrl: "https://www.2100-shotokan.dk/calendar",
    classesUrl: "https://www.2100-shotokan.dk/information/traeningstider",
    // Classes can name belts: "KATA (grøn+)"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.2100-shotokan.dk/information/traeningstider",
        now,
      ).then((classes) =>
        classes.map((c) => ({
          ...c,
          rankRange:
            getRankRangeFromBeltColors(c.className, skifRanks) ?? c.rankRange,
        })),
      ),
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.2100-shotokan.dk", loadParams),
  },
  {
    sourceId: "alleroed-karate-dojo",
    name: "Allerød Karate Dojo",
    zip: "3450",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendarUrl: "https://www.akd.dk/traening/calendar",
    classesUrl: "https://www.akd.dk/traening/traeningstider-og-holdoversigt",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.akd.dk/traening/traeningstider-og-holdoversigt",
        now,
      ),
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.akd.dk", loadParams),
  },
  {
    sourceId: "itosu-kai-karate-do-slagelse",
    name: "Itosu-Kai Karate-do Slagelse",
    zip: "4200",
    type: "club",
    federation: ["dkarf"],
    calendarUrl: "https://slagelsekarate.dk/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://slagelsekarate.dk", loadParams),
  },
  {
    sourceId: "bosatsu-itosu-kai-karatedo",
    name: "Bosatsu Itosu-kai Karatedo",
    zip: "2500",
    type: "club",
    federation: ["dkarf"],
    calendarUrl: "https://www.bosatsu.dk/calendar",
    classesUrl: "https://www.bosatsu.dk/hold/loerdagstraening",
    // Each team has a page of its own in the menu, naming its times. The
    // Saturday training is repeated on several; Lørdagstræning's is the one
    loadClasses: ({ now }: { now: Date }) =>
      fetch$("https://www.bosatsu.dk/").then(($) => {
        const teams = new Map(
          $('a[href^="/hold/"]')
            .toArray()
            .map((a) => [$(a).attr("href")!, $(a).text().trim()] as const)
            .filter(([href]) => !href.includes("skifte-hold")),
        );
        return Promise.all(
          [...teams].map(([href, team]) =>
            fetchClasses(new URL(href, "https://www.bosatsu.dk/"), now, {
              unnamed: team,
            }).then((classes) =>
              classes.filter(
                (c) =>
                  c.weekday !== "SA" ||
                  c.className === team ||
                  href.includes("loerdag"),
              ),
            ),
          ),
        ).then((classes) => classes.flat());
      }),
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.bosatsu.dk", loadParams),
  },
  {
    sourceId: "vejle-shotokan-karate-do",
    name: "Vejle Shotokan Karate-Do",
    zip: "7100",
    type: "club",
    federation: ["dkarf", "skif", "dif"],
    calendarUrl: "https://www.shotokan.dk/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.shotokan.dk", loadParams),
    classesUrl: "https://www.shotokan.dk/hold/traeningstider",
    // "Stævnetræning / Gradueringstræning-selvtræning (fredag & søndag)" is
    // two classes: Stævnetræning on the other days
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.shotokan.dk/hold/traeningstider", now).then(
        (classes) =>
          classes.map((c) => {
            const [, first, second] =
              /^(.+?) \/ (.+?) \(fredag & søndag\)$/.exec(c.className) ?? [];
            if (!first) return c;
            const className = ["FR", "SU"].includes(c.weekday) ? second : first;
            return {
              ...c,
              className,
              ...getAgeAndRankFromClassName(className),
              type: null,
            };
          }),
      ),
  },
  {
    sourceId: "vordingborg-karateklub",
    name: "Vordingborg Karateklub",
    zip: "4760",
    type: "club",
    federation: ["iogkf", "dkarf", "dif"],
    calendarUrl: "https://www.vordingborg-karate.dk/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.vordingborg-karate.dk", loadParams),
    classesUrl: "https://www.vordingborg-karate.dk/traeningen/traeningstider",
    // Instructor training and meetings aren't classes: "Følgende torsdage …
    // Datoer kommer senere", "Herefter er der instruktørmøde …"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.vordingborg-karate.dk/traeningen/traeningstider",
        now,
      ).then((classes) =>
        classes.filter(
          (c) => !/instruktør|datoer kommer senere/i.test(c.className),
        ),
      ),
  },
  {
    sourceId: "braedstrup-shotokan-karate-klub",
    name: "Brædstrup Shotokan Karate Klub",
    zip: "8740",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendarUrl: "https://www.braedstrup-shotokan.dk/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.braedstrup-shotokan.dk", loadParams),
    classesUrl: "https://www.braedstrup-shotokan.dk/information",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.braedstrup-shotokan.dk/information", now),
  },
  {
    sourceId: "kalundborg-karateklub-dokan",
    name: "Kalundborg Karateklub Dokan",
    zip: "4400",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendarUrl: "https://kalundborgkarate.mento.club/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://kalundborgkarate.mento.club/", loadParams),
    classesUrl: "https://kalundborgkarate.mento.club/hold-tidersted",
    // Grades given as belt colours: "Hvid-grøn bælter", "Brun/Sort-bælter"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://kalundborgkarate.mento.club/hold-tidersted",
        now,
      ).then((classes) =>
        classes.map((c) => ({
          ...c,
          rankRange:
            getRankRangeFromBeltColors(c.className, skifRanks) ?? c.rankRange,
        })),
      ),
  },
  {
    sourceId: "halsnaes-karate-do",
    name: "Halsnæs Karate Do - Frederiksværk Crossgym og Kampsport",
    zip: "3300",
    type: "club",
    federation: ["skif", "dkarf", "dif", "dgi"],
    calendarUrl: "https://halsnaeskaratedo.mento.club/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://halsnaeskaratedo.mento.club", loadParams),
    classesUrl: "https://halsnaeskaratedo.mento.club/traeningstider-2023",
    // Frederiksværk CrossGym & Kampsport: its fitness classes aren't karate
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://halsnaeskaratedo.mento.club/traeningstider-2023",
        now,
      ).then((classes) =>
        classes.filter((c) => !/crossgym|funktionel/i.test(c.className)),
      ),
  },
  {
    sourceId: "holbaek-karate-do",
    name: "Holbæk Karate-Do",
    zip: "4300",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendarUrl: "https://www.holbaek-karate.dk/kalender/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.holbaek-karate.dk/kalender", loadParams),
    classesUrl: "https://www.holbaek-karate.dk/traening-54/traeningstider-hkd",
    // Beginners are named by their belt: "Begyndere (10. kyu/hvidt bælte)"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.holbaek-karate.dk/traening-54/traeningstider-hkd",
        now,
      ).then((classes) =>
        classes.map((c) => ({
          ...c,
          rankRange:
            getRankRangeFromBeltColors(c.className, skifRanks) ?? c.rankRange,
        })),
      ),
  },
  {
    sourceId: "hoeng-karate-klub",
    name: "Høng Karate Klub",
    zip: "4270",
    type: "club",
    federation: ["gkif", "dkarf", "dif", "dgi", "dai"],
    classesUrl: "https://www.hongkarate.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.hongkarate.dk/", now, { monGrades: false }),
  },
  {
    sourceId: "glostrup-karate-klub-yujo-kai",
    name: "Glostrup Karate Klub, Yujo-Kai",
    zip: "2600",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    classesUrl:
      "https://www.glostrupkarateklub.dk/info-om-klubben/traeningstider",
    // Teams are named by their belts: "Hvidbæltehold", "Brunbæltehold"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.glostrupkarateklub.dk/info-om-klubben/traeningstider",
        now,
      ).then((classes) =>
        classes.map((c) => ({
          ...c,
          rankRange:
            getRankRangeFromBeltColors(c.className, skifRanks) ?? c.rankRange,
        })),
      ),
    calendarUrl: "https://www.glostrupkarateklub.dk/medlemsinfo/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.glostrupkarateklub.dk", loadParams),
  },
  {
    sourceId: "saiko",
    name: "Saiko",
    zip: "5230",
    type: "club",
    federation: ["skif", "dkarf"],
    calendarUrl: "https://saikoodense.dk/kalender/",
    // calendarUrl: https://saikoodense.dk/staevnekalender/
    classesUrl: "https://saikoodense.dk/",
    // Each team has its own page, linked from a card on the front page that
    // gives its days, which Kampteknik's page leaves out. Classes a page
    // names are its team's: "Orangebælter (B3)" on Børnehold 8-14 år. Kids
    // grade in kyu, by the adults' belts
    loadClasses: async ({ now }: { now: Date }) => {
      const $ = await fetch$("https://saikoodense.dk/");
      const days = new Map<string, string>();
      for (const card of $(".elementor-cta").toArray()) {
        const href = $(card).find("a").attr("href");
        if (href && !days.has(href)) {
          days.set(href, $(card).find(".elementor-cta__description").text());
        }
      }
      const teams = await Promise.all(
        [...days].map(async ([href, day]) => {
          const page$ = await fetch$(href);
          const team = page$("title")
            .text()
            .replace(/ - Saiko Odense$/, "");
          page$("body").prepend(page$("<p>").text(day));
          return renderClasses(page$("body"), now, {
            unnamed: team,
            monGrades: false,
          }).map((c) => {
            const className =
              c.className === team ? team : `${team}, ${c.className}`;
            const { ageRange, rankRange } = getAgeAndRankFromClassName(
              className,
              { monGrades: false },
            );
            return {
              ...c,
              className,
              ageRange,
              rankRange:
                getRankRangeFromBeltColors(className, skifRanks) ?? rankRange,
            };
          });
        }),
      );
      return teams.flat();
    },
  },
  {
    sourceId: "gribskov-karate",
    name: "Gribskov Karate",
    zip: "3200",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendarUrl: "https://medlem.gribskovkarate.dk/calendar",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://medlem.gribskovkarate.dk", loadParams),
    classesUrl: "https://www.gribskovkarate.dk/tr%C3%A6ning",
    // One class is named in brackets, like a note: "Mandag 18.30- 20.00
    // (Voksen farvet bælter)"; some classes are named by belt colour
    loadClasses: async ({ now }: { now: Date }) =>
      renderClasses(
        (await fetchText("https://www.gribskovkarate.dk/tr%C3%A6ning")).replace(
          /(\d[:.]\d{2})\s*\(([^()<]+)\)/g,
          "$1 $2",
        ),
        now,
      ).map((c) => ({
        ...c,
        rankRange:
          getRankRangeFromBeltColors(c.className, skifRanks) ?? c.rankRange,
      })),
  },
  {
    sourceId: "musashi-shotokan-karate-do",
    name: "Musashi Shotokan Karate-do",
    zip: "2500",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendarUrl: "https://www.musashi.dk/calendar",
    classesUrl: "https://www.musashi.dk/bliv-medlem/hold-beskrivelser",
    loadEvents: (loadParams: LoadParams) =>
      fetchMentoclub("https://www.musashi.dk", loadParams),
  },
  {
    sourceId: "amager-karate-klub",
    name: "Amager Karate Klub",
    zip: "2770",
    type: "club",
    federation: ["gkif", "dkarf"],
    classesUrl: "https://www.amagerkarate.dk/memberportal/frontpage/page/10439",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.amagerkarate.dk/memberportal/frontpage/page/10439",
        now,
        { monGrades: false },
      ),
    // ForeningLet website without a calendar
  },
  {
    sourceId: "gladsaxe-karate-klub",
    name: "Gladsaxe Karate Klub",
    zip: "2860",
    type: "club",
    federation: ["dkarf"],
    classesUrl:
      "https://gladsaxekarateklub.dk/cms/TeamOverviewpreview.aspx#schematic",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://gladsaxekarateklub.dk/cms/", now),
    calendarUrl: "https://gladsaxekarateklub.dk/cms/Activity.aspx",
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://gladsaxekarateklub.dk/cms/", loadParams).then(
        (events) =>
          events
            .map((e) => ({
              ...e,
              title: e.title.replace("GKC", "Gladsaxe Karate Cup"),
              location:
                [e.location, e.address].filter(Boolean).join(", ") ||
                (e.title.includes("Kalundborg")
                  ? "Kalundborg Gymnasium og HF, J. Hagemann-Petersens Allé 4, 4400 Kalundborg"
                  : "") ||
                null,
            }))
            .filter(
              (e) =>
                !e.title.includes("Weekendlejr") &&
                !e.title.includes("Team GKK"),
            ),
      ),
  },
  {
    sourceId: "taifu-karate-dojo",
    name: "Taifu Karate Dojo",
    zip: "3300",
    type: "club",
    calendarUrl:
      "https://www.taifu.dk/klub/taifu-karate-dojo/sider/aktiviteter",
    federation: ["dkarf"],
    classesUrl: "https://www.taifu.dk/klub/taifu-karate-dojo/sider/aktiviteter",
    loadClasses: ({ now }: { now: Date }) =>
      fetchHoldsportClasses({ clubId: 26219, contentId: 3697598 }, now),
    loadEvents: (loadParams: LoadParams) =>
      fetchHoldsportEvents(
        { clubId: 26219, contentId: 3697598 },
        loadParams,
      ).then((events) => events.filter((e) => e.event_type !== 2)),
  },
  {
    sourceId: "set-online-karate",
    name: "SET Online Karate",
    type: "platform",
    federation: ["dkarf"], // wkf really
    calendarUrl:
      "https://www.sportdata.org/karate/set-online/calendar_main.php",
    loadEvents: () =>
      fetchIcsEvents(
        "https://www.google.com/calendar/ical/office@sportdata.org/public/basic.ics",
      ).then((events) =>
        events
          .filter((event) => event.location?.includes("DENMARK"))
          .map((e) => ({
            ...e,
            summary: e.summary?.replace(/, DENMARK$/, ""),
            url: e.description?.match(/https?:\/\/\S+/)?.[0] ?? undefined,
          })),
      ),
  },
  {
    sourceId: "egedal-karate",
    name: "Egedal Karate",
    zip: "3660",
    type: "club",
    federation: ["gkif", "dkarf"],
    calendarUrl: "https://www.egedalkarate.dk/calendar.asp",
    classesUrl: "https://www.egedalkarate.dk/side.asp?ID=34201",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.egedalkarate.dk/side.asp?ID=34201", now, {
        monGrades: false,
      }),
    // TODO: loadEvents: build KlubNet support  https://www.intra-kom.dk/klubnet/klubnetinfo.asp
  },
  {
    sourceId: "odder-shotokan-karate-do-kai",
    name: "Odder Shotokan Karate Do-kai",
    zip: "8300",
    type: "club",
    federation: ["hdki", "dkarf"],
    websiteUrl: "https://odder-karate.dk/",
    classesUrl: "https://odder-karate.dk/traening/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://odder-karate.dk/traening/", now),
  },
] as const;
