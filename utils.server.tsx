import { TZDate, tz } from "@date-fns/tz";
import type { CheerioAPI } from "cheerio";
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import Fuse from "fuse.js";
import type { Weekday, WeekdayStr } from "rrule";
import { RRule } from "rrule";
import {
  addDays,
  addWeeks,
  differenceInCalendarDays,
  differenceInHours,
  endOfDay,
  getISOWeek,
  isEqual,
  max,
  setISOWeek,
  startOfDay,
  startOfISOWeek,
  startOfWeek,
} from "date-fns";
import { convertIcsCalendar } from "ts-ics";
import { danishWeekDayRE, ranksByFederation } from "./utils";

export const normalizeString = (str: string) =>
  str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll(/[^a-z0-9]/gi, " ")
    .split(" ")
    .sort((a, b) => a.localeCompare(b))
    .join(" ");

// How well one string is found in the other, both ways, from 0 (the same)
const fuseScore = (a: string, b: string) =>
  Math.min(
    new Fuse([a], {
      includeScore: true,
      isCaseSensitive: false,
      ignoreFieldNorm: true,
      ignoreLocation: true,
      findAllMatches: true,
    }).search(b)[0]?.score || 1,
    new Fuse([b], {
      includeScore: true,
      isCaseSensitive: false,
      ignoreFieldNorm: true,
      ignoreLocation: true,
      findAllMatches: true,
    }).search(a)[0]?.score || 1,
  );

// A name's letters in order, written together: "Drage Cup" and "DrageCup",
// "Jule Karate Camp" and "JULEkarateCAMP" are one name, and "TigerCup 2015"
// has "TIGER CUP" in it. Only whole: searched in fuzzily, "Asai Cup 2025" is
// near enough "Shotokan Cup 2025". Not a short one, as "EM" is in "Karate
// seminar"
const squashString = (str: string) =>
  str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll(/[^a-z0-9]/gi, "");

export const fuseCompare = (aRaw: string, bRaw: string) => {
  const a = normalizeString(aRaw);
  const b = normalizeString(bRaw);
  // Often a string against itself: no need to search
  if (a === b) return 0;
  const aSquashed = squashString(aRaw);
  const bSquashed = squashString(bRaw);
  const [shorter, longer] = [aSquashed, bSquashed].sort(
    (x, y) => x.length - y.length,
  );
  if (shorter.length >= 5 && longer.includes(shorter)) {
    return 0;
  }
  return fuseScore(a, b);
};

// Whether two events' titles name one event: not by their year, as "Lion Cup
// 2026" and "Shoshinsha Cup 2026" have "Cup 2026" in common, but "Oyama Cup
// 2026" and "Oyama Cup" are one. Only titles: a location's postcode can look
// like a year, "2000 Frederiksberg". A short name, "CUP 2019" or "VM", only
// where it leads: "VM i Tokyo" is one, but "Suhari Cup" and "SKIF Cup" aren't
// "CUP 2019", nor one another through it
const yearRE = /\b(?:19|20)\d{2}\b/g;
const titleWords = (title: string) =>
  title.replace(yearRE, " ").split(/\s+/).map(squashString).filter(Boolean);
// A federation by its abbreviation, as most calendars name it: the union's own
// "Dansk Karate Union Sommerlejr 2025" is the clubs' "DKU sommerlejr 2025"
const withFederationAbbreviations = (title: string) =>
  title
    .replace(/dansk karate union/gi, "DKU")
    .replace(/dansk karate forbund/gi, "DKarF");
// Kumite by its Danish word, as many calendars name it: DKU's "DKU Kumite
// samling" is Kenzoku's "Kampsamling"
const withKampForKumite = (title: string) =>
  title.replace(/(?<!\p{L})kumite(?:-|\s+(?=samling|seminar))?/giu, "kamp");
export const compareEventTitles = (aTitle: string, bTitle: string) => {
  const a = withKampForKumite(withFederationAbbreviations(aTitle));
  const b = withKampForKumite(withFederationAbbreviations(bTitle));
  const [short, long] = [titleWords(a), titleWords(b)].sort(
    (x, y) => x.join("").length - y.join("").length,
  );
  const shortName = short.join("");
  const leads = long.some(
    (_, i) => long.slice(0, i + 1).join("") === shortName,
  );
  if (shortName.length < 5 && !leads) return 1;
  return fuseCompare(a.replace(yearRE, " "), b.replace(yearRE, " "));
};

// A title in the words other calendars use for the same: "DAO Graduering" is
// a "Dangraduering", "DM" "Danmarksmesterskaberne". Not "EM" or "VM" (only
// on the card): written out, "Europamesterskaberne" and "Verdensmesterskaberne"
// are near "Danmarksmesterskaberne" to a fuzzy search, and so to one another
export const tidyTitle = (title: string) =>
  title
    // Some of SET Online's are HTML-escaped
    .replace(/&amp;/g, "&")
    .replace(/–/g, "-")
    .replace(/DAO Graduering/i, "Dangraduering")
    // As a word of its own: "Shodan graduering" stays as it is
    .replace(/(?<!\p{L})dan[ -]graduering/iu, "Dangraduering")
    .replace(/sortbæltegradueringen/i, "Dangraduering")
    .replace("DANMARKSMESTERSKABERNE", "Danmarksmesterskaberne")
    // Roskilde's short names for the union's camps
    .replace(/^DKU SB[ -]lejr/i, "DKU Sort- og brunbæltelejr")
    .replace(/^DKU BJ[ -]lejr/i, "DKU Børne- og juniorlejr")
    .replace(/ - Holbæk/g, "")
    // As words, so "DM i Kata" is "Danmarksmesterskaberne i Kata"
    .replace(/(?<![\p{L}\p{N}])DM(?![\p{L}\p{N}])/gu, "Danmarksmesterskaberne")
    .replace("SAVE THE DATE", "")
    // A Klubmodul event made as a copy of another: "NB! Kopi af: Nytårtræning
    // med Bura Sensei"
    .replace(/^NB! Kopi af:/i, "")
    // A price per option of one event: "Dansk Gasshuku - 1 dag (420 kr.)"
    .replace(/\s*\(\d+(?:[.,]\d+)?\s*kr\.?\)/gi, "")
    // The time, which the event has: "DAO - Dommerkursus (kl. 10.00)",
    // "Prøv en idræt kl 10-12.30"
    .replace(/\s*\(kl\.?\s*[\d.:\s-]+\)/g, "")
    .replace(
      /\s+kl\.?\s*\d{1,2}(?:[.:]\d{2})?(?:\s*-\s*\d{1,2}(?:[.:]\d{2})?)?$/,
      "",
    )
    // A date that may change, also misspelt: "FORLØBIG dato for
    // Sommeraktivitet", "Sommerlejr (foreløbig dato)"
    .replace(/^fore?l(?:ø|oe)big\s+dato\s*(?:for\s+|:\s*)/i, "")
    .replace(/\s*\(fore?l(?:ø|oe)big\s+dato\)/gi, "")
    // A note that more is to come: "Shotokan-cup 2026 (mere info kommer)"
    .replace(
      /\s*\((?:mere\s+)?info(?:rmation)?\s+(?:kommer|følger)[^)]*\)/gi,
      "",
    )
    .trim()
    .replace(/^-/, "")
    .trim();

// A class named by its age group and level, also with "børn" missing its
// last letter: "Begynder bør"
const classNameRE =
  /^(?:hold\s+)?(?:(?:børn?|voksne|voksen|unge|junior|ungdom)[\s,]*(?:nybegyndere|begyndere|begynder|let\s*øvede|øvede)|(?:nybegyndere|begyndere|begynder|let\s*øvede|øvede)\s*(?:børn?|voksne|voksen|unge|junior|ungdom))(?![\p{L}])/u;

// The phrases in a comma-separated list, for lists of words written as text
const phrases = ([text]: TemplateStringsArray) =>
  text
    .split(",")
    .map((phrase) => phrase.trim())
    .filter(Boolean);

// A pattern for any of the given words, as whole words
const wordsRE = (words: string[]) =>
  new RegExp(`(?<![\\p{L}])(?:${words.join("|")})(?![\\p{L}])`, "u");

// Places abroad, in an event's title or where it is: "Senior EM Armenien",
// "Lejr i Frankrig", "Zaragoza, Spanien". As words, so a Danish word with
// one inside isn't abroad
const abroadRE = wordsRE([
  // Countries, in Danish and in English, and what's from them: "Polish Open",
  // "Swedish Open". Lithuania also misspelt: "Europamesterskaberne Lithauen"
  ...phrases`
    spanien, spain, ungarn, hungary, finland, italien, italy, letland, latvia,
    estland, estonia, litauen, lithauen, lithuania, sverige, sweden, swedish,
    norge, norway, tyskland, germany, frankrig, france, belgien, belgium,
    nederlandene, netherlands, holland, polen, poland, polish, tjekkiet, czech,
    slovakiet, slovakia, kroatien, croatia, østrig, austria, schweiz,
    switzerland, portugal, grækenland, greece, cypern, cyprus, armenien,
    armenia, georgien, georgia, rumænien, romania, tyrkiet, turkey, serbien,
    serbia, england, united kingdom, irland, ireland, irish, luxembourg,
    usbekistan, uzbekistan
  `,
  // Where it ends a title or a place: "VM i Japan", "Tokyo, Japan". Not
  // "Japan aften" at a club, or "Japan Karate Shotorenmei"
  "japan(?=\\s*(?:$|[,.)]))",
  // Cities, also misspelt ("Sabaki Cup" > "Warzawa, Polen"), and halls and
  // tournaments by their names: Malmö's "Baltiska hallen", Koblenz's
  // "Sporthalle Oberwerth", "All-Japan Sabaki tournament". "Arawaza Cup" is in
  // Belgium, and "Banzai Cup" in Berlin's "Horst-Korber-Sportzentrum". Lund
  // only with its cup, as it's a Danish name too
  ...phrases`
    barcelona, montesilvano, tokyo, amsterdam, bergen, halmstad, helsingborg,
    malmø, malmö, lund cup, sävsjö, gothenburg, göteborg, hamborg, hamburg,
    berlin, erfurt, erfuhrt, frankfurt, paris, salzburg, coruna, coruña, liege,
    liège, dublin, tashkent, warszawa, warzawa, warsaw, all-japan, oberwerth,
    baltiska hallen, arawaza cup, hradec, stockholm, london, düsseldorf,
    düsseldorff, miami, florida, gøteborg, matsuyama, lisboa, lisbon, budapest,
    rusland, russia, venedig, venice, guadalajara, santiago, scottish,
    youth league, serie a, series a, istanbul, german, banzai cup, horst-korber,
    prag, prague, praha
  `,
  // Luxembourg's cup, also run together ("LionCup"), and a competition named
  // in German: "SprottenWettkampf"
  "lion ?cup",
  "\\p{L}*wettkampf",
  // A conference in English is the style's abroad: "I.S.A Martial Arts
  // Conference", "Shurite Martial Arts International Conference"
  "conference",
]);

// What the title of an event for a federation's members contains: those it
// picks, its coaches, referees, instructors and black belts. These are listed
// only on the federation's page, and only from its own sources: "Senior
// Precamp EM", "Talentcenter Øst - Kata", "Aspirantsamling", "DKarF
// dommerkursus", "Licensinstruktørkursus DKarF", "DAN kollegie i Saiko"
const forMembersPhrases = phrases`
  trænerweekend, aspirantsamling, talent, precamp, instruktørkursus, kollegie
`;

const forMembersREs = [
  // Referees' and officials' courses: "Dommer kursus Viborg", "DKarF
  // dommerkursus", "Dommer og official stævne"
  /dommer(?:\s*og\s*official)?\s*(?:kursus|træning|seminar|stævne)/u,
  // Courses for referees, coaches and their assistants: "Dommeruddannelse i
  // Shobu Ippon Danmark", "DKF træner assistent uddannelse"
  /(?:dommer|træner|instruktør|assistent)[\s-]*uddannelse/u,
  // The union's courses for coaches by their modules: "Dkarf kursus: kata 2",
  // "DkarF. Kumite 1", "Dansk Karate Forbund - Kata 1"
  /(?:dkarf|forbund|kursus)\b.*(?<![\p{L}])(?:kata|kumite)\s*[123](?![\p{L}\p{N}])/u,
  /instruktør\s*samling/u,
  // The union's talent centres and national team: "TC Vest - Ålborg",
  // "Landholdssamling (alle)", "Kumite landshold - samling", "JKA:
  // Landsholdstræning"
  /lands?holds?(?:samling|træning)/u,
  /(?<![\p{L}])(?:kata|kumite)\s+landshold(?![\p{L}])|(?<![\p{L}])landshold\s+(?:kata|kumite)(?![\p{L}])/u,
  wordsRE(["tc"]),
  // The union's courses for coaches, and a style's licences for them: "Dansk
  // Karate Forbund - Træner 2B", "Skif C-licens", "B-licenskursus"
  /(?<![\p{L}])træner\s*(?:1|2a|2b|3)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}])[a-d]-?licens/u,
];

// What the title of an event not to list contains
const notForListingPhrases = [
  // The club's sign-ups, trials, meetings and admin, and paying for a talent
  // centre: "Generald forsamling", "Talentcenterlicens forår 2025"
  ...phrases`
    tilmelding, prøvetime, lukket, bestyrelsesmøde, bestyrelsemøde,
    instruktørmøde, assistentmøde, fællesmøde, åben dojo, udviklingsgruppe,
    centerlicens, assistenttræner, bestyrelsen, bestyrelsesdag, administration, general forsamling, informationsaften,
    info-aften, infoaften, website seminar, klub-modul, prøve-dangraduering,
    gradueringsudtagelse, indstilling, instilling, kategorier til,
    gæsteinstruktør, førstehjælpskursus, indskrivning, betalingsfrist,
    sidste frist, årsrapport, opsparingskonto
  `,
  // Cancelled, postponed or a placeholder
  ...phrases`aflyst, aflysning, udskydes, placeholder`,
  // The club's own parties, meals, outings, internal tournaments and other
  // sports: "Video aften for børn og unge", "Fællesbillede"
  ...phrases`
    voksenfest, julebanko, juletræsfest, julefest, julefrokost, juleforkost,
    høstfest, sommerfest, oktoberfest, pokalfest, klubfest, sakurafest,
    diskofest, diskotek, nytårskur, juleklip, juleskrab, nissecup, hygge, grill,
    gløgg, filmaften, popcorn, lalandia, kagami biraki, fastelavn, halloween,
    prisuddeling, sportsgalla, dyrehavsbakken, sommerhustur, fællesbillede,
    spisning, frokost, middag, pizza, smagning, pølser, biograftur, airtrix,
    bowling, kanotur, socialt, socialdag, teambuilding, forældreaften,
    forældredag, forældreugen, familiedag, gåtur, løbetur, natløb, nat løb,
    gadeløb, skovløb, -løb, mtb, tour de france, bakkentur,
    overnatning i skoven, svømning, håndbold, triatlon, trille-trolde,
    katten af tønden, tekken, yoga, konditest, kettelbell, kettlebell, bjj,
    brazilian jiu, paintball, juleafslutnig, julefroksot, forårsfest, sommersjov,
    evaluering, bruger hallen, julekalender, sommerløb, virtuelt run, klubaften,
    verdensrekord, ungeråd, vægtklub, teen aften, klubturnering, klub stævne,
    klubstævne, klubmesterskab, klublejr, miniput, afslutning, aflsutning
  `,
  // Chores and helping out: "OPSTILLING Shoshincha Cuup", "Hjælp med stander
  // til Aarhus Festuge", "Osōji 2026 - klargøring af klubbens lokaler"
  ...phrases`
    rengøring, maledag, opsætning, opstilling, kæmper/coach, frivillig, hjælper,
    kom og hjælp,
    hjælpe til, hjælp med, renovering, oprydning, klargøring af, køre fra,
    vedligeholdelsesdag, erstatningslokaler, fraflytning
  `,
  // Recruiting for classes, and sales. Not events open to the public, though
  // they're for everyone rather than karateka: "Kulturnat", "Gladsaxe dagen"
  ...phrases`
    opstart, sæsonstart, sæson start, nye hold, nyt hold, introhold,
    nye medlemmer, nye elever, prøver time, klub kumite, optager nye, åbent for nye, modtager ny, start til karate,
    gymnasie-besøg, aftensalg, lotteri, loppemarked, bestilling, mundbind,
    gratis i en måned, keyhanger, brodering, tshirt, entrebillet, gi-salg, indkøb af gi, årsmærker
  `,
  // Notices about the club's halls, hours and members: "Træning flyttet til
  // Kildeskovshallen", "Al voksentræning SLÅET SAMMEN kl.18-19", "Klubben
  // udlånt til Klaus", "Danser har den store Sal", "INFO: cykelløb i Hillerød"
  ...phrases`
    lokaleændring, holdændring, utilgængelig, træner sammen, plads til flere, flyttet til, slået sammen, træner samlet,
    afholdte hold, flytteweekend, flyttedag, udlånt, danser har, bus til,
    cykelløb, ferie, tandlæge, hudlæge
  `,
  // Holidays and days off: "Skærtorsdag (helligdag)", "2. Pinsedag"
  ...phrases`
    grundlovsdag, store bededag, pinsedag, helligdag, påskedag, langfredag,
    skærtorsdag, palmesøndag, himmelfart, juleaften, juledag, nytårsaften,
    nytårsdag, skt. hans, skole fridag, sommertid
  `,
  // Classes and school visits: "Elite - Hold 1 (lige uge)", "Mikro Karate"
  ...phrases`
    elite - hold, mikro karate, mikor karate, kamphold, fysisk test,
    skoleklasse
  `,
];

// What the whole title of an event not to list is: days off, placeholders a
// calendar was left with ("Busy", "Dæk"), and a weekly class
const notForListingTitles = new Set(phrases`
  påske, pinse, 1. maj, fridag, busy, dæk, læge, test, jujitsu, kihon, slet
`);

const notForListingREs = [
  // Also misspelt: "Generald forsamling Præstø"
  /general\p{L}*\s*forsamling/u,
  // A general assembly, a school's after-school club and a visit to teach:
  // "SKIF GF", "Rolfkrake skolen's SFO", "Undervise elever på
  // Præstemoseskolen", and parties
  wordsRE(["gf", "sfo", "undervise", "fest"]),
  // A new team: "NYT STÆVNEHOLD! - GRATIS FOR MEDLEMMER"
  /(?<![\p{L}])nyt\s+\p{L}*hold(?![\p{L}])/u,
  // Chores at the club: "Arbejdsdag", "Arbejdsweekend med køkkenbyggeri"
  /(?<![\p{L}])arbejds/u,
  // A class named by its age group and level, which a calendar may list only
  // once ahead: "Børn, begyndere", "Begynder børn". Not "Begynderstævne"
  classNameRE,
  // A team's weekly class: "Ungdomshold/voksenhold", "Børnehold (fra 7 år)",
  // and teams named together with "hold" only once: "Børne/ungdomshold
  // (begyndere/øvede)", "Børne- og ungdomshold"
  /^(?:(?:børne|ungdoms|voksen|junior|senior|mini|familie)(?:hold(?:et)?)?(?:\s*[/&+]\s*|-?\s+og\s+|-))*(?:børne|ungdoms|voksen|junior|senior|mini|familie)hold(?:et)?\s*(?:\([^)]*\))?$/u,
  // …and a club's: "Greve Karates voksenhold"
  /^[\p{L} -]+s\s+(?:børne|ungdoms|voksen|junior|senior|mini|familie)hold(?:et)?$/u,
  // A discipline's weekly class, perhaps with a note: "Kobudo (bemærk ændret
  // tidspunkt)", "Kata". Not "Kata Seminar"
  /^(?:kobudo|kata|kumite|kihon|sparring|randori)(?:\s*\((?![^)]*(?:seminar|stævne|cup|lejr))[^)]*\)|\s+[-–]\s+(?:bemærk|ændret|flyttet|ny tid)\b.*)?$/u,
  // Classes: "Børn (Hvid/blå bælter)", "Mini_karate 2", "Lynhold", "Kidzz (5-6
  // år)", and those who signed up for something else: "for tilmeldte:
  // klargøring til opvisning"
  /^(?:(?:børn|voksne?)\s*[(/]|(?:børn|voksne?), \d+ år|mini[-_ ]?karate|lynhold|kidzz \(|begynderhold|for tilmeldte:|test )/u,
  /video\s*aften|fælles\s*foto|tilbage i\s/u,
  // The club's walks and Friday treats: "Gå-Fællesskabs tur", "Fredags Cafe
  // for Greve karates børnehold", "FredagsSjov for KIDS"
  /gå[\s-]*fællesskab|fredags\s*(?:cafe|sjov)/u,
  // A class every other week, and a team's times: "Elite - Hpld 2 (lige
  // uge)", "Børneholdet træner fra 18:00-19:00"
  /\((?:u?lige) uger?\)|holdet træner\b/u,
  // Notices: "Sort og brun bælter se her", "Start af den nye Karatesæson",
  // "Start Kata/Kumite hold", "Zoom Test meeting"
  /(?<![\p{L}])se her(?![\p{L}])|\bnye?\s+\p{L}*sæson|^start\b.*\bhold$/u,
  wordsRE(["zoom"]),
  // Not at a place: "Verdensmesterskaberne livestream!", "Online IOGKF World
  // Gasshuku"
  wordsRE(["livestream", "online"]),
  // The weights club, also apart: "VÆGT klub (+18år)"
  /vægt\s+klub/u,
  // For the club's own teams: "Kata dag for børneholdene", "Fællestræning
  // for kl. 18+19+20-holdene", "Kobudo (sai+bo) - kun junior/voksenhold"
  /(?<![\p{L}])for\s[^,]*holdene(?![\p{L}])/u,
  // …and one of them: "Karate turnering for PANTER holdet", "Gladsaxe Karate
  // Cup for Panterholdet", "Gæstetræner til voksenholdet, kl. 13,00"
  /(?<![\p{L}])(?:for|til)\s+(?:\p{L}+\s?)?holdet(?![\p{L}])/u,
  // …or all of them: "Turtels dag for børnehold I & II", "Turtel-aften for
  // alle hold"
  /(?<![\p{L}])for\s+(?:alle\s+hold|børnehold)(?![\p{L}])/u,
  /(?<![\p{L}])kun\s+(?:for\s+)?[\p{L}/+-]*hold(?![\p{L}])/u,
  // A grading's rehearsal, also misspelt: "For-Gradueirng til Sortbælte"
  /(?<![\p{L}])for-?grad[eu]/u,
  // Meetings: "Udviklingsmøde", "best.møde", but not "møder 17.30"
  /møde(?![\p{L}])/u,
  // The club's own: "Dan ceremoni", where it hands out the new black belts'
  // diplomas, and "Forårssæsonen begynder"
  /dan[ -]?ceremoni|sæsonen (?:begynder|starter)/u,
  // Postponed: "Weekendlejr i Hadsund er udsat."
  /(?<![\p{L}])udsat/u,
  /\d\.?\s*klasse\s+fra\s/u,
];

// Whether an event is one to list: roughly, not the trainings and the club's
// own events its calendar also has, nor what isn't an event. What's open to
// the public stays, though it's for everyone rather than karateka. What's for
// a federation's members stays too, on its page: forMembers
export const isForListing = (
  event: { title: string; location?: string },
  { forMembers = false }: { forMembers?: boolean } = {},
) => {
  const title = event.title.toLowerCase();
  const location = (event.location || "").toLowerCase();
  const membersOnly =
    forMembersPhrases.some((phrase) => title.includes(phrase)) ||
    forMembersREs.some((re) => re.test(title));
  if (membersOnly && !forMembers) return false;
  // A demonstration or an open house is for the public, whatever else goes
  // on there: "Åbent hus og loppemarked i RCYN", "Opvisning ved
  // Grundtvigskirkens sommerfest". Not when it's cancelled or a practice for
  // one: "Træning AFLYST pga. Opvisninger", "for tilmeldte: klargøring til
  // opvisning"
  if (
    /åbent? hus|opvisning/u.test(title) &&
    !title.includes("aflyst") &&
    !title.includes("træning") &&
    !title.startsWith("for tilmeldte:")
  ) {
    return true;
  }
  if (
    notForListingTitles.has(title) ||
    notForListingPhrases.some((phrase) => title.includes(phrase)) ||
    notForListingREs.some((re) => re.test(title))
  ) {
    return false;
  }
  return (
    // A training with a guest instructor is a seminar: "Træning med
    // Kagawa Shihan", "Shihan Murakami 8. dan - Træning". Not
    // Hillerød's "Shihankai træning", a meeting of its instructors, or
    // Holbæk's monthly "Dangradueringstræning Sensei Tonny N."
    // The national team's and the talent centres' trainings are their
    // gatherings: "JKA: Landsholdstræning", "Talentcenter træning- Kastrup".
    // A training camp or a seminar is an event too: "Weekend træningslejr -
    // Birkedal", "DKKO Seminar - Kamptræning v. Dennis Truelsen"
    (!title.includes("træning") ||
      membersOnly ||
      /lejr|seminar|camp|gasshuku/u.test(title) ||
      (/(?<![\p{L}])(?:sensei|shihan)(?![\p{L}])/u.test(title) &&
        !title.includes("graduering"))) &&
    // Not "Vinterlejr 2017 med t-shirt", the camp
    !(title.includes("t-shirt") && !title.includes("med t-shirt")) &&
    // Not a jubilee's reception, which is open to all: "Roskilde Karate
    // Klub 50 års jubilæumsreception"
    !(title.includes("reception") && !title.includes("jubilæum")) &&
    // Not "Fælles fødselsdagstræning"
    !(
      (title.includes("fødselsdag") || title.includes("fødseldag")) &&
      !title.includes("træning")
    ) &&
    // Visits to a school's classes, which aren't open to the public:
    // "Karateintro Idrætstime Grønnevang Skoles 7.klasser". Not "Kvindernes
    // Kampidrætsdag - Karate-intro"
    !(/karate-?intro/u.test(title) && /skole|klasse/u.test(title)) &&
    // Not where a guest instructor is from: "Seminar med Keelan Gannon
    // Sensei, 4. dan HDKI Ireland"
    !abroadRE.test(
      title.replace(/\d+\.\s*dan(?:\s+[a-z]{2,5})?\s+\p{L}+/gu, ""),
    ) &&
    !abroadRE.test(location) &&
    // A grading, except for black belts: "Shodan graduering". Also without
    // its last letter, or otherwise misspelt: "KYU graduerin", "Grrauering
    // PANTER holdet", "Gradiering juni", "Forgarduering kodomo"
    !(
      (title.includes("graduerin") ||
        title.includes("gradering") ||
        /grr?auering|gradiering|garduering/u.test(title)) &&
      !title.includes("dangraduerin") &&
      !title.includes("sortbæltegraduerin") &&
      !/dan[ -]graduerin/u.test(title)
    ) &&
    !(title.includes("graduering") && title.includes("junior")) &&
    !location.includes("zoom")
  );
};

// A title without a detail after a dash, in brackets or after a colon, and not
// in capitals, to show for an event that several calendars list: "Seminar med
// Bob Nash, 7. dan" rather than "Bob Nash seminar Rødovre - fra 3. kyu", and
// "Shoshinsha Cup" rather than "Shoshin Cup(Kata) - Slagelse" or "COACH: 8.
// Shobu Ippon Tournament"
export const isPlainTitle = (title: string) => {
  const withoutYear = title.replace(yearRE, "").trim();
  return (
    !/\s[-–]\s|\(|:/.test(withoutYear) &&
    withoutYear !== withoutYear.toUpperCase()
  );
};

// The event whose title to show for several that are one: of the plain
// titles, the one most sources use, or of those used equally the first with
// a Danish ordinal, or else the first. One
// club's "Shobu ippon stævne for stævnehold" is its note to its own team about
// what the others call "8. Shobu Ippon Tournament". Titles that differ by the
// year, the punctuation or a federation count as one, so "DKU Kataseminar"
// stays over two clubs' "Kataseminar"
export const mostUsedTitle = <T extends { title: string; sourceId: string }>(
  events: readonly T[],
  federations: readonly string[],
) => {
  const name = (title: string) =>
    withFederationAbbreviations(title)
      .replace(yearRE, " ")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => !federations.includes(word))
      .join("");
  const names = new Map(events.map((e) => [e, name(e.title)]));
  const uses = (event: T) =>
    new Set(
      events
        .filter((e) => names.get(e) === names.get(event))
        .map((e) => e.sourceId),
    ).size;
  return (
    events
      .filter((e) => isPlainTitle(e.title))
      .reduce<T | undefined>(
        (a, b) =>
          a &&
          (uses(a) > uses(b) ||
            (uses(a) === uses(b) &&
              (ordinalRE.test(a.title) || !ordinalRE.test(b.title))))
            ? a
            : b,
        undefined,
      ) ?? events[0]
  );
};
// An ordinal written the Danish way, with a full stop: "9. Shobu Ippon
// Tournament", which is the one to show of it and "9 Shobu Ippon Tournament"
const ordinalRE = /(?<![\p{N}.])\p{N}+\.\s+\p{L}/u;

// Which championship beyond Denmark an event is, if it's one: "EKO EM",
// "Europamesterskaberne" and "European Championship" are all "EM", and "Nordic
// Championship" and "Nordiske mesterskaber i Ålborg" are "NM". Their titles
// tell one federation's EM from another's no better than that
export const internationalChampionship = (title: string) =>
  /(?<![\p{L}\p{N}])EM(?![\p{L}\p{N}])/u.test(title) ||
  /europamesterskab|european\s+champion/iu.test(title)
    ? "EM"
    : /(?<![\p{L}\p{N}])[VW]M(?![\p{L}\p{N}])/u.test(title) ||
        /verdensmesterskab|world\s+champion/iu.test(title)
      ? "VM"
      : /(?<![\p{L}\p{N}])NM(?![\p{L}\p{N}])/u.test(title) ||
          /nordiske?\s+mesterskab|nordic\s+champion/iu.test(title)
        ? "NM"
        : undefined;

// A style's championship by its English name, which doesn't say how far it
// reaches: "Itosu-ryu International Championships"
const internationalChampionshipsRE = /international\s+championship/iu;

// Whether two titles can be one camp's. Not when only one is for children: a
// federation can hold its "Børnelejr" and its "Sommerlejr" on the same days
const campRE = /(?:lejr|lejer|camp|gasshuku)(?!\p{L})/iu;
const childrensCampRE = /børn|junior|(?<!\p{L})(?:mini|kids)/iu;
export const canBeSameCamp = (a: string, b: string) =>
  campRE.test(a) &&
  campRE.test(b) &&
  childrensCampRE.test(a) === childrensCampRE.test(b);

// Whether two titles can be one seminar's or weekend's, where at least one
// names only its kind and what it trains: Bushi's "JKS Kata Seminar" is JKS
// Danmark's "JKS Åben Kata weekend m. Sensei Arimoto 5.Dan JKS". Not when they
// train different things or are for different ages: a "Kumite Seminar" and a
// "Kata weekend", or a "Børneseminar" and a "Seminar". Fighting is kumite,
// in Danish or English, and may be one word with its kind: a club's
// "Kampseminar" is DKU's "Fighting Seminar 2022"
const courseRE = /(?:seminar|weekend|kursus|samling)(?!\p{L})/iu;
const disciplineRE = /kata|kumite|kobudo|kamp(?!sport)|fighting/giu;
const audienceRE = /børn|junior|voksen|voksne/giu;
const onlyCourseWordRE =
  /^(?:kata|kumite|kobudo|kamp|fighting)?(?:seminar|weekend|kursus|samling)?$/u;
const canBeSameCourse = (
  a: string,
  b: string,
  federations: readonly string[],
) => {
  const kinds = (title: string, re: RegExp) =>
    [
      ...new Set(
        (title.toLowerCase().match(re) ?? []).map((kind) =>
          kind === "kamp" || kind === "fighting" ? "kumite" : kind,
        ),
      ),
    ]
      .sort()
      .join();
  const namesOnlyCourse = (title: string) =>
    title
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .every(
        (word) =>
          /^\d*$/.test(word) ||
          fillerWords.has(word) ||
          federations.includes(word) ||
          onlyCourseWordRE.test(word),
      );
  return (
    courseRE.test(a) &&
    courseRE.test(b) &&
    (namesOnlyCourse(a) || namesOnlyCourse(b)) &&
    kinds(a, disciplineRE) === kinds(b, disciplineRE) &&
    kinds(a, audienceRE) === kinds(b, audienceRE)
  );
};

// Whether a title only names a kind of event, like "Sommerlejr 2024", "DAO
// Sommerlejr" or "Kata Seminar". Many clubs and federations hold events with
// such titles in the same weeks, so the titles alone can't show that two
// events are the same one. A title with anything more, like "Sommerlejr -
// Ebeltoft" or "Seminar med Bob Nash", names a particular event
const eventKindRE =
  /^(?:(?:sommer|vinter|påske|efterårs|forårs|jule|nytårs|weekend|trænings|summer|winter)?(?:lejr|lejer|camp)|gasshuku|seminar|kursus|weekend|samling|stævne)$/u;
const fillerWords = new Set(phrases`
  karate, kata, kumite, i, og, for, med, the, børn, børne, junior, juniorer,
  voksne, voksen, sommer, vinter, summer, winter
`);
export const isGenericTitle = (
  title: string,
  federations: readonly string[],
) => {
  const words = title
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !/^\d+$/.test(word));
  return (
    words.some((word) => eventKindRE.test(word)) &&
    words.every(
      (word) =>
        eventKindRE.test(word) ||
        fillerWords.has(word) ||
        federations.includes(word),
    )
  );
};

// Whether two titles share a name of at least six letters, like "Bob Nash" in
// "Seminar med Bob Nash, 7. dan" and "Bob Nash seminar Rødovre - fra 3. kyu".
// The name is whole words of one title, found in the other with its words
// written together: "Sort- og brunbælte seminar" names the camp in "DKU Sort-
// og brunbæltelejr". But "Fitnessboksning" and "Kickboksning" only share part
// of a word. Years, numbers, filler words, words for a kind of event and
// words for a club don't count as a name
const clubWords = new Set(phrases`
  klub, klubben, karateklub, karateklubben, karateskole, dojo, begyndere
`);
const nameWords = (title: string) =>
  title
    .toLowerCase()
    .replace(yearRE, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(
      (word) =>
        word &&
        !/^\d+$/.test(word) &&
        !fillerWords.has(word) &&
        !clubWords.has(word) &&
        !eventKindRE.test(word),
    )
    .map(squashString);
export const shareName = (a: string, b: string) => {
  const [aWords, bWords] = [nameWords(a), nameWords(b)];
  // Every run of one title's words, written together
  const runs = (words: string[]) =>
    words.flatMap((_, start) =>
      words
        .slice(start)
        .map((_, i) => words.slice(start, start + i + 1).join("")),
    );
  return (
    runs(aWords).some(
      (run) => run.length >= 6 && bWords.join("").includes(run),
    ) ||
    runs(bWords).some((run) => run.length >= 6 && aWords.join("").includes(run))
  );
};

// Whether a title names two events, each in its own half: "Oyama Cup og
// Danmarksmesterskaberne/Fyn Open 2021" does "Oyama Cup" and
// "Danmarksmesterskaberne i knockdown + Fyn Open"
const severalNamesRE = /\s(?:og|&|\+)\s/i;
export const namesBoth = (title: string, a: string, b: string) => {
  const parts = title.split(severalNamesRE);
  const names = (event: string, other: string) =>
    parts.some((part) => shareName(part, event) && !shareName(part, other));
  return names(a, b) && names(b, a);
};

// Events without the club's classes. A class is a title that one calendar has
// in at least four different weeks within eight weeks, like Itosu-kai's
// weekly "Begynder børn" or Karlslunde's fortnightly "Nybegyndere / Let øvede
// - VOK". A cup held every year, a monthly squad gathering or a camp listed
// once for each of its days doesn't come that often
const eightWeeks = 8 * 7 * 24 * 60 * 60 * 1000;
export const withoutClasses = <
  T extends { title: string; start: Date; sourceCalendarUrl: string },
>(
  events: T[],
) => {
  const key = (event: T) =>
    `${event.sourceCalendarUrl} ${event.title.toLowerCase().trim()}`;
  const weeks = new Map<string, Set<number>>();
  for (const event of events) {
    const week = +startOfWeek(event.start, {
      weekStartsOn: 1,
      in: tz("Europe/Copenhagen"),
    });
    weeks.set(key(event), (weeks.get(key(event)) ?? new Set()).add(week));
  }
  const classes = new Set(
    [...weeks]
      .filter(([, starts]) => {
        const sorted = [...starts].sort((a, b) => a - b);
        return sorted.some(
          (start, i) =>
            i + 3 < sorted.length && sorted[i + 3] - start < eightWeeks,
        );
      })
      .map(([title]) => title),
  );
  return events.filter((event) => !classes.has(key(event)));
};

// Events with a calendar's entries for one event's days joined: Gilleleje's
// "Træning med Kagawa Shihan" on the 9th and the 10th, Hadsund's "Sommerlejr,
// Bosei, Præstø" on each of its four days. An entry with the same title that
// starts on the day the last one ends or the next is another of its days. Not
// one with a day between them: Gentofte's "Gæstetræning med Lacho Sensei"
// Monday and Wednesday are two trainings. Joined over several days, it takes
// them whole, as one time from the first day's to the last day's would read
// as one long session. A joined event is where its first entry was
export const withDaysJoined = <
  T extends {
    title: string;
    start: Date;
    end?: Date | null;
    sourceCalendarUrl: string;
  },
>(
  events: T[],
) => {
  const key = (event: T) =>
    `${event.sourceCalendarUrl} ${event.title.toLowerCase().trim()}`;
  // Each event's first entry, and that entry's event with its days joined
  const firstEntries = new Map<T, T>();
  const joined = new Map<T, T>();
  const latest = new Map<string, T>();
  for (const event of events.toSorted((a, b) => +a.start - +b.start)) {
    const first = latest.get(key(event));
    const sofar = first && joined.get(first)!;
    const sofarEnd = sofar && (sofar.end ?? sofar.start);
    const inDenmark = { in: tz("Europe/Copenhagen") };
    if (
      !first ||
      !sofar ||
      !sofarEnd ||
      +startOfDay(event.start, inDenmark) >
        +addDays(startOfDay(sofarEnd, inDenmark), 1, inDenmark)
    ) {
      latest.set(key(event), event);
      firstEntries.set(event, event);
      joined.set(event, event);
      continue;
    }
    const end = max([sofarEnd, event.end ?? event.start]);
    const isOneDay =
      +startOfDay(sofar.start, inDenmark) === +startOfDay(end, inDenmark);
    firstEntries.set(event, first);
    joined.set(first, {
      ...sofar,
      start: isOneDay
        ? sofar.start
        : new Date(+startOfDay(sofar.start, inDenmark)),
      end: isOneDay ? end : new Date(+endOfDay(end, inDenmark)),
    });
  }
  return events
    .filter((event) => firstEntries.get(event) === event)
    .map((event) => joined.get(event)!);
};

// Whether two events' locations can be one place. One calendar names its
// places alike each time: its "Den store sal" and "Den lille sal" are two.
// Calendars name them too unlike to tell from the names, "Store dojo" and
// "Taifu, Industrivej 19b, 3300 Frederiksværk", even one club's website and
// Facebook page, but not with other postcodes, unless the rest of the address
// is the same: the union's "Måløv Ny Hal, Måløv Hovedgade, 2720 Måløv" is
// Måløv's 2760. An event without a location can be anywhere
const postcodeRE = /\b[1-9]\d{3}\b/g;
const postcodes = (location: string): string[] =>
  location.match(postcodeRE) ?? [];
type Placed = { sourceCalendarUrl: string; location?: string };
export function canBeSamePlace(a: Placed, b: Placed) {
  if (!a.location || !b.location) return true;
  if (a.sourceCalendarUrl === b.sourceCalendarUrl) {
    return fuseCompare(a.location, b.location) < 0.42;
  }
  const aPostcodes = postcodes(a.location);
  const bPostcodes = postcodes(b.location);
  return (
    !aPostcodes.length ||
    !bPostcodes.length ||
    aPostcodes.some((postcode) => bPostcodes.includes(postcode)) ||
    squashString(a.location.replace(postcodeRE, "")) ===
      squashString(b.location.replace(postcodeRE, ""))
  );
}

// Items in groups of those that match, also through another: A and C are in
// one group when B matches both. In the items' order
function groupMatching<T>(items: T[], matches: (a: T, b: T) => boolean) {
  const left = new Set(items);
  const groups: T[][] = [];
  for (const item of items) {
    if (!left.delete(item)) continue;
    const group = [item];
    // Grows as it's gone through, until nothing left matches any in it
    for (const member of group) {
      for (const other of left) {
        if (!matches(member, other)) continue;
        left.delete(other);
        group.push(other);
      }
    }
    groups.push(group.sort((a, b) => items.indexOf(a) - items.indexOf(b)));
  }
  return groups;
}

export interface ListedEvent {
  title: string;
  start: Date;
  end?: Date;
  location?: string;
  federation?: readonly string[];
  sourceId: string;
  sourceCalendarUrl: string;
}

// What grouping asks of an event, worked out once, as it asks it of every pair
// of the thousands of past events
interface Listing<T extends ListedEvent = ListedEvent> {
  event: T;
  // The start of its first day, and its end or the end of that day
  from: number;
  to: number;
  // The start of its last day
  lastDay: number;
  federations: string[];
  isGeneric: boolean;
}

// Umbrella bodies that clubs of every style belong to
const umbrellaFederations = ["dgi", "dif", "dai", "*"];

const toListings = <T extends ListedEvent>(events: T[]): Listing<T>[] => {
  const inDenmark = { in: tz("Europe/Copenhagen") };
  const allFederations = [
    ...new Set(events.flatMap((e) => e.federation ?? [])),
  ];
  return events.map((event) => {
    const from = +startOfDay(event.start, inDenmark);
    const to = +(event.end ?? endOfDay(event.start, inDenmark));
    const words = event.title.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return {
      event,
      from,
      to,
      // An end at midnight is the end of the day before
      lastDay: +startOfDay(Math.max(from, to - 1), inDenmark),
      // Its club's, or one its title names: a platform like Karatestævner has
      // no federation, but its "DKarF Danmarksmesterskaberne" is DKarF's
      federations: allFederations.filter(
        (f) =>
          !umbrellaFederations.includes(f) &&
          (event.federation?.includes(f) || words.includes(f)),
      ),
      isGeneric: isGenericTitle(event.title, allFederations),
    };
  });
};

// Whether two calendars' listings are of the same event
const isSameEvent = (aListing: Listing, bListing: Listing) => {
  const { event: a, ...aFacts } = aListing;
  const { event: b, ...bFacts } = bListing;
  // The days first, as comparing every pair's titles takes minutes
  if (aFacts.from >= bFacts.to || bFacts.from >= aFacts.to) return false;
  if (!canBeSamePlace(a, b)) return false;

  const shareFederation = aFacts.federations.some((f) =>
    bFacts.federations.includes(f),
  );
  const startTogether = aFacts.from === bFacts.from;
  const endTogether = aFacts.lastDay === bFacts.lastDay;
  const areOnSameDays = startTogether && endTogether;
  const areSeveralDays =
    aFacts.from < aFacts.lastDay && bFacts.from < bFacts.lastDay;
  // The same several days, or the first of them for an entry with only its
  // start: Randers' "Sabaki Camp 2016" at 9.00 on the day Ashihara
  // Sønderborg's "DAO sommerlejr - Bosei" starts
  const areOnSameSeveralDays =
    (areOnSameDays && areSeveralDays) ||
    (startTogether &&
      (!a.end || !b.end) &&
      (aFacts.from < aFacts.lastDay || bFacts.from < bFacts.lastDay));

  // A title that only names a kind of event, like "Sommerlejr", matches
  // another only in one federation: in the same week, a DAO club's
  // "Sommerlejr" and a JKS club's "JKS Sommerlejr" are different camps. Nor
  // are two of several days that neither start nor end together one, like
  // Gladsaxe's "Sommerlejr" from Sunday to Saturday and Bushi's "JKS
  // Sommerlejr" from that Wednesday to the Sunday after
  if (
    compareEventTitles(a.title, b.title) < 0.3 &&
    ((!aFacts.isGeneric && !bFacts.isGeneric) ||
      (shareFederation && (startTogether || endTogether || !areSeveralDays)))
  ) {
    return true;
  }

  if (shareFederation) {
    // An EM or a VM. On the same days, two DKU clubs' "EKO EM" and "EM for
    // voksne og U18" are one championship, but a WKB club's "EM i Grækenland"
    // is another
    const championship = internationalChampionship(a.title);
    if (championship && championship === internationalChampionship(b.title)) {
      return true;
    }
    // …and a style's "International Championships" on the very same days as
    // one: SET Online's "Itosu-ryu International Championships" is Itosu-Kai
    // Dragør's "Stilarts Verdensmesterskaberne", both in Kolding
    if (
      areOnSameSeveralDays &&
      ((internationalChampionshipsRE.test(a.title) &&
        internationalChampionship(b.title)) ||
        (internationalChampionshipsRE.test(b.title) &&
          internationalChampionship(a.title)))
    ) {
      return true;
    }
    // A camp on the very same days, whatever each club calls it: BS Karate's
    // "Sommerlejr" is Nivå's "WKB Danish summer camp"
    if (
      a.sourceId !== b.sourceId &&
      areOnSameSeveralDays &&
      canBeSameCamp(a.title, b.title)
    ) {
      return true;
    }
    // …or a seminar on the very same days, one of them named only by its
    // kind: Bushi's "JKS Kata-Weekend" is Hørsholm's "Kata weekend med Sensei
    // Yamaguchi, 7. dan JKS HQ"
    if (
      a.sourceId !== b.sourceId &&
      areOnSameSeveralDays &&
      canBeSameCourse(a.title, b.title, [
        ...aFacts.federations,
        ...bFacts.federations,
      ])
    ) {
      return true;
    }
  }

  // Titles that differ more but share a name, like "Seminar med Bob Nash, 7.
  // dan" and "Bob Nash seminar Rødovre - fra 3. kyu". One calendar names an
  // event alike each time, so its "Shotokan Pandaerne" and "Shotokan Tigrene"
  // are two teams. Two calendars' need more in common, as "Kaizen Sakura
  // Doryoku Cup" and another club's "Sakura Fest" aren't one event:
  // - a federation, or a platform's event, which is some club's: Kumite
  //   Technology's "Danish Open 2025 - Ashihara Karate" is Ashihara København's
  //   "Danish Open Viborg"
  // - or the days and the address, postcode and all: Roskilde's
  //   "Danmarksmesterskaberne i knockdown + Fyn Open" and Ashihara Sønderborg's
  //   "Danmarksmesterskaberne i Knock-Down Karate samt Fyn Open i Semikontakt"
  return (
    a.sourceCalendarUrl !== b.sourceCalendarUrl &&
    (shareFederation ||
      !aFacts.federations.length ||
      !bFacts.federations.length ||
      (areOnSameDays &&
        a.location === b.location &&
        /\d.*\b[1-9]\d{3}\b/.test(a.location ?? ""))) &&
    shareName(a.title, b.title)
  );
};

// Groups with each club's event that's on a day the club got wrong moved into
// the others' group: Hørsholm's calendar has "9. Shobu Ippon Tournament,
// Hørsholm" on Monday 1 March, its organiser and nine clubs on Saturday 6
// March. That's a group of at least two other clubs, within a week, with a
// title like it. They must share a name, and not only a kind of event: two
// clubs' "Sommerlejr" a week apart are two camps, and so are a DAO club's
// "Dangraduering" and a DKarF club's, or "Wado Danmarksmesterskaberne" and the
// DKarF championship a week before. Nor is it a group the club is in already:
// Bushi's "Opstilling 'kampen om Øresund'" the day before is its own
const week = 7 * 24 * 60 * 60 * 1000;
const kindOfEventRE = /\p{L}*(?:mesterskab|graduering|dommer)\p{L}*/giu;
const withWrongDaysMoved = <T extends ListedEvent>(groups: Listing<T>[][]) => {
  const clubs = (group: Listing[]) =>
    new Set(group.map(({ event }) => event.sourceId));
  const gap = (a: Listing, b: Listing) =>
    Math.max(a.from - b.to, b.from - a.to);
  const nameOf = ({ event }: Listing) =>
    event.title.replace(kindOfEventRE, " ");

  const left = new Set(groups);
  const wrongDays = new Set<Listing<T>>();
  for (const group of groups) {
    const [lone] = group;
    if (clubs(group).size > 1) continue;
    const distance = (other: Listing[]) =>
      Math.min(...other.map((listing) => gap(listing, lone)));
    const [nearest] = [...left]
      .filter(
        (other) =>
          clubs(other).size > 1 &&
          !clubs(other).has(lone.event.sourceId) &&
          other.some(
            (listing) =>
              gap(listing, lone) <= week &&
              compareEventTitles(listing.event.title, lone.event.title) < 0.3 &&
              shareName(nameOf(listing), nameOf(lone)) &&
              canBeSamePlace(listing.event, lone.event),
          ),
      )
      .sort((a, b) => distance(a) - distance(b));
    if (!nearest) continue;
    nearest.push(...group);
    for (const listing of group) wrongDays.add(listing);
    left.delete(group);
  }
  return { groups: [...left], wrongDays };
};

// The calendars' events in groups of those that are one. The groups are in
// order of their days, from the next or from the latest past one. In a group,
// the first event is the one whose time is shown: the one over most days, then
// with the shortest time, as that's a time of day and not the whole day. One
// on the wrong day is last
export const groupEvents = <T extends ListedEvent>(
  events: T[],
  cotemporality: "past" | "future",
): T[][] => {
  const listings = toListings(events);

  // An entry for two events at once: the union's "Oyama Cup og
  // Danmarksmesterskaberne/Fyn Open 2021" is both "Oyama Cup" and
  // "Danmarksmesterskaberne i knockdown + Fyn Open", which Roskilde's
  // calendar has as two on that day. It's listed with each, and doesn't make
  // them one
  const isForTwo = (listing: Listing<T>) => {
    const same = listings
      .filter((other) => other !== listing && isSameEvent(other, listing))
      .map(({ event }) => event);
    return same.some((a) =>
      same.some(
        (b) =>
          a.sourceCalendarUrl === b.sourceCalendarUrl &&
          namesBoth(listing.event.title, a.title, b.title),
      ),
    );
  };
  const forTwo = listings.filter(isForTwo);
  const { groups, wrongDays } = withWrongDaysMoved(
    groupMatching(
      listings.filter((listing) => !forTwo.includes(listing)),
      isSameEvent,
    ).map((group) => [
      ...group,
      ...forTwo.filter((both) => group.some((one) => isSameEvent(one, both))),
    ]),
  );

  const byStart = (a: Listing, b: Listing) =>
    (+a.event.start - +b.event.start) * (cotemporality === "past" ? -1 : 1);
  const daysAfterFirst = ({ from, lastDay }: Listing) => lastDay - from;
  // One without an end has no time to show
  const length = ({ event: { start, end } }: Listing) =>
    end ? +end - +start : Infinity;
  return groups
    .map((group) =>
      group.sort(
        (a, b) =>
          Number(wrongDays.has(a)) - Number(wrongDays.has(b)) ||
          daysAfterFirst(b) - daysAfterFirst(a) ||
          length(a) - length(b) ||
          byStart(a, b),
      ),
    )
    .sort(([a], [b]) => byStart(a, b))
    .map((group) => group.map(({ event }) => event));
};

// A location without the parts it repeats: Gentofte's Facebook place
// "Ordruphallen, Ejgårdsvej 11, 2920 Charlottenlund, 2920 Charlottenlund", a
// Tribe Events venue's "4000 Roskilde, 4000", and Ashihara Sønderborg's
// "Viborg, 8800 Viborg", where a postcode or a town is given again by itself
const postcodeAndTownRE = /^(\d[\d-]*\d)\s+(.+)$/u;
// A club's own name as its Facebook page has it, with a tagline after a dash:
// "Gentofte Shotokan Karate-Do Kai - Karate for hele familien". Only the
// club's name stays
export const withoutPageTagline = (location: string, name: string) =>
  location
    .split(", ")
    .map((part) =>
      name && part.toLowerCase().startsWith(`${name.toLowerCase()} - `)
        ? name
        : part,
    )
    .join(", ");

// …nor parts that aren't places yet, a dash, "TBA", "tilgår", "Mere
// information følger", or a map's link: "https://maps.apple/p/1W1a80t1uBUUX-"
const noPlaceRE =
  /^(?:[-–—?.]+|tba|tbd|tilgår|(?:mere\s+)?info(?:rmation)?\s+(?:følger|kommer)(?:\s+senere)?|https?:\/\/\S+)$/iu;
export const withoutRepeatedPlaceParts = (location: string) => {
  const parts = location
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !noPlaceRE.test(part));
  const postcodesAndTowns = parts
    .map((part) => part.match(postcodeAndTownRE))
    .filter((match) => match !== null);
  const tidied = parts
    .filter(
      (part, i) =>
        // The last of a part given twice, where an address has its town
        parts.findLastIndex((p) => p.toLowerCase() === part.toLowerCase()) ===
          i &&
        !postcodesAndTowns.some(
          ([whole, postcode, town]) =>
            whole !== part &&
            (part === postcode || part.toLowerCase() === town.toLowerCase()),
        ),
    )
    .join(", ");
  // A town and its postcode as two parts at the end, as the address has them:
  // "Taifu, Industrivej 19b, Frederiksværk, 3300", "TK Ungdomsgård, Tuborgvej
  // 185, 2400, København NV". And set off from the street before them:
  // "Ambolten 2 6000 Kolding", "Evensølundvej 5 4720 Præstø"
  return tidied
    .replace(
      /(\p{L}\.? \d{1,3} ?[a-zA-Z]?) ([1-9]\d{3} \p{L}[^,]*)$/u,
      "$1, $2",
    )
    .replace(/, (\p{L}[\p{L} .-]*), ([1-9]\d{3})$/u, ", $2 $1")
    .replace(/, ([1-9]\d{3}), (\p{L}[\p{L} .-]*)$/u, ", $1 $2");
};

// Items at one place, in groups: by their locations matching, also through
// another's: "Ambolten 2" and "Kolding" are one place when a third has
// "Ambolten 2, 6000 Kolding". In the items' order, without those that have no
// location
export function groupLocations<T extends { location?: string | null }>(
  items: T[],
) {
  const isSamePlace = (a: string, b: string) =>
    fuseCompare(a.replaceAll(",", ""), b.replaceAll(",", "")) < 0.42;
  return groupMatching(
    items.filter((item) => item.location),
    (a, b) => isSamePlace(a.location!, b.location!),
  );
}

// The days of the week from Monday, in Danish and as RRule's, and their
// names in English too
const weekdayNames = phrases`
  mandag, tirsdag, onsdag, torsdag, fredag, lørdag, søndag
`;
const rruleWeekdays = [
  RRule.MO,
  RRule.TU,
  RRule.WE,
  RRule.TH,
  RRule.FR,
  RRule.SA,
  RRule.SU,
];
const rruleWeekdaysByFullDanishName: Record<string, Weekday> =
  Object.fromEntries(
    [
      ...weekdayNames,
      ..."monday tuesday wednesday thursday friday saturday sunday".split(" "),
    ].map((name, i) => [name, rruleWeekdays[i % 7]]),
  );
// A weekday's place in the week, by its first letters: "tirs", "Torsdage"
const dayIndex = (day: string) =>
  weekdayNames.findIndex((name) =>
    name.startsWith(day.toLowerCase().replace(/e$/, "").slice(0, 3)),
  );
const danishWeekDayREG = new RegExp(
  danishWeekDayRE.source,
  danishWeekDayRE.flags + "g",
);
export const getRRuleWeekdaysByFullDanishName = (
  line: string,
): [Weekday, ...Weekday[]] | null => {
  const weekdays = Array.from(
    new Set<string>(line.match(danishWeekDayREG) || []),
  ).map(
    (match) =>
      rruleWeekdaysByFullDanishName[
        match.toLowerCase().replace(/(?<=dag)e$|(?<=day)s$/, "")
      ],
  );
  if (weekdays.length === 0) return null;
  return weekdays as [Weekday, ...Weekday[]];
};

const inlineElements = new Set(
  `a,abbr,acronym,audio,b,bdi,bdo,big,br,button,canvas,cite,code,data,
  datalist,del,dfn,em,embed,font,i,iframe,img,input,ins,kbd,label,map,mark,
  meter,noscript,object,output,picture,progress,q,ruby,s,samp,script,
  select,slot,small,span,strong,sub,sup,svg,template,textarea,time,
  tt,u,var,video,wbr`
    .split(",")
    .map((s) => s.trim()),
);
// Elements laid out as blocks. Browsers lay out other tags they don't know
// inline, as with an editor's "<xspan>Mandag kl. 17 - 18</xspan><xspan>i den
// gamle gymnastiksal</xspan>"; but a custom element, named with a hyphen, is
// usually styled as a block
const blockElements = new Set(
  `address,article,aside,blockquote,body,caption,center,col,colgroup,dd,
  details,dialog,dir,div,dl,dt,fieldset,figcaption,figure,footer,form,frame,
  frameset,h1,h2,h3,h4,h5,h6,head,header,hgroup,hr,html,legend,li,listing,
  main,marquee,menu,nav,noframes,ol,optgroup,option,p,plaintext,pre,search,
  section,summary,table,tbody,td,tfoot,th,thead,title,tr,ul,xmp`
    .split(",")
    .map((s) => s.trim()),
);
const isBlockTag = (tagName: string) =>
  !inlineElements.has(tagName) &&
  (blockElements.has(tagName) || tagName.includes("-"));

type TextTree = string | [string, ...string[]] | [TextTree, ...TextTree[]];

// Selectors of a stylesheet's display:none rules, but not those in @media
// and other at-rule blocks, which only apply some of the time
function hidingSelectors(css: string) {
  const selectors: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  let start = 0;
  let selector = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{" && depth++ === 0) {
      selector = text.slice(start, i).trim();
      start = i + 1;
    } else if (text[i] === "}" && --depth === 0) {
      const hides = /display\s*:\s*none/i.test(text.slice(start, i));
      if (hides && !selector.startsWith("@")) {
        selectors.push(...selector.split(","));
      }
      start = i + 1;
    } else if (text[i] === ";" && depth === 0) {
      // @import, @charset
      start = i + 1;
    }
  }
  return selectors;
}

// Elements the page hides from visitors: the hidden attribute, inline
// display:none, or a display:none rule in the page's own stylesheets. Pages
// keep outdated content around this way.
function getHiddenNodes(node: AnyNode) {
  let documentRoot = node;
  while (documentRoot.parent) documentRoot = documentRoot.parent;
  const $ = cheerio.load(documentRoot);

  const hidden = new Set<AnyNode>(
    $(
      '[hidden], [style*="display:none" i], [style*="display: none" i]',
    ).toArray(),
  );
  const styles = $("style").toArray();
  for (const selector of styles.flatMap((s) => hidingSelectors($(s).text()))) {
    try {
      for (const el of $(selector.trim()).toArray()) hidden.add(el);
    } catch {
      // Selectors cheerio can't match, like :hover
    }
  }
  return hidden;
}

// Time ranges in words, as a dash between the times: "fra 18.00 til 19.30"
// and "18.00 - kl. 19.30" are "18.00-19.30"
// Weekdays shortened ahead of a time, written out: "man+ons 17-18", "lør
// 10-11", "tir+tors 17-19", "man-tors 19-20". Only there, as "man" is a word
// too, and not ahead of ages: "… man 15-17 år"
const shortDays = "man|tirs?|ons|tors?|fre|lør|søn";
const shortDayRE = new RegExp(`^(?:${shortDays})$`);
const shortDaysRE = new RegExp(
  `(?<![\\p{L}])(${shortDays})\\.?(?=(?:\\s*(?:[+,/&-]|og)\\s*(?:${shortDays})\\.?)*\\s+(?:kl\\.?\\s*)?\\d{1,2}(?:[.:]\\d{2})?\\s*[-–]\\s*\\d{1,2}(?:[.:]\\d{2})?(?!\\d|\\s*år))`,
  "giu",
);
const withFullWeekdays = (text: string) =>
  text.replace(shortDaysRE, (_, day: string) => weekdayNames[dayIndex(day)]);

// Weekdays through to another, each written out: "mandag til torsdag" and
// "Man- til torsdag" are "mandag, tirsdag, onsdag og torsdag", as is a dash
// between days three or more apart: "Mandag-torsdag", "Mandag-fredag". A
// dash between closer days joins just those two, the days a club trains
// twice a week: "Tirsdag - Torsdag". Nor days in a list of dashes: "Mandag
// - Onsdag - Fredag"
const dayRangeRE = new RegExp(
  `(?<!\\p{L}|(?:${weekdayNames.join("|")}|${shortDays})e?\\.?\\s*[-–]\\s*)(${weekdayNames.join("|")}|${shortDays})e?\\.?(\\s*-?\\s+til\\s+|\\s*[-–]\\s*)(${weekdayNames.join("|")}|${shortDays})e?\\.?(?!\\p{L}|\\s*[-–]\\s*(?:${weekdayNames.join("|")}|${shortDays}))`,
  "giu",
);
const withDayRanges = (text: string) =>
  text
    .replace(dayRangeRE, (whole, from: string, joint: string, to: string) => {
      const [first, last] = [dayIndex(from), dayIndex(to)];
      if (first < 0 || last <= first) return whole;
      if (!/til/i.test(joint) && last - first < 3) return whole;
      const days = weekdayNames.slice(first, last + 1);
      return `${days.slice(0, -1).join(", ")} og ${days.at(-1)}`;
    })
    // A weekend right before a time is its Saturday and Sunday: "Weekend:
    // 10.00 - 14.00", "Weekenden kl. 9-10", "Weekender 11-12"
    .replace(
      /(?<!\p{L})weekend(?:en|erne|er)?(?=\s*[:\-–]?\s*(?:kl\.?\s*)?\d{1,2}(?:[:.,]\d{2})?\s*(?:[-–]|till?\s))/giu,
      "lørdag og søndag",
    );

const withDashedRanges = (text: string) =>
  withFullWeekdays(withDayRanges(text))
    .replace(
      /\b(?:fra\s+)?(\d{1,2}[:.]\d{2})(?:\s+till?\s+(?:kl\.?\s*)?|\s*[-–]\s*kl\.?\s*)(\d{1,2}[:.]\d{2})\b/gi,
      "$1-$2",
    )
    // …and whole hours after "kl.", or before an end with minutes: "kl. 17
    // til 18", "fra kl. 17 til kl. 18", "18 til 19.30", though not ages:
    // "6 til 9 år"
    .replace(
      /\b(?:fra\s+)?kl\.?\s*(\d{1,2})\s+till?\s+(?:kl\.?\s*)?(\d{1,2}(?:[:.]\d{2})?)\b(?![:.,]?\d|\s*år)/gi,
      "$1-$2",
    )
    .replace(
      /\b(?:fra\s+)?(\d{1,2})\s+till?\s+(?:kl\.?\s*)?(\d{1,2}[:.]\d{2})\b/gi,
      "$1-$2",
    )
    // …also with commas: "mandag og onsdag 17,00 til 18,00", "fra kl. 17,00
    // til kl 18,00"
    .replace(
      /\b(?:fra\s+)?(\d{1,2}),(\d{2})(?:\s+till?\s+|\s*[-–]\s*)(?:kl\.?\s*)?(\d{1,2}),(\d{2})\b/gi,
      "$1.$2-$3.$4",
    );

// A table cell's lines, split on <br>, with its time ranges dashed
const tableCellLines = ($: cheerio.CheerioAPI, cell: AnyNode) =>
  cheerio
    .load(($(cell).html() ?? "").replace(/<br\s*\/?>/gi, "\n"))
    .text()
    .split("\n")
    .map((line) => withDashedRanges(line.replace(/\s+/g, " ").trim()))
    .filter(Boolean);

// A table's rows, each a list of its cells' lines. A cell spanning rows is in
// each of them: Sunday's "Se kalenderen og Facebook for aktuelle søndags
// aktiviteter." beside three teams
type TableRows = string[][][];
function tableRows($: cheerio.CheerioAPI): TableRows {
  const spanning: { lines: string[]; rows: number }[] = [];
  return $("tr")
    .toArray()
    .map((row) => {
      const cells = $(row).children("td, th").toArray();
      const lines: string[][] = [];
      for (let column = 0; cells.length || spanning[column]?.rows; column++) {
        const spanned = spanning[column];
        if (spanned?.rows) {
          spanned.rows--;
          lines.push(spanned.lines);
          continue;
        }
        const cell = cells.shift()!;
        lines.push(tableCellLines($, cell));
        const span = Number($(cell).attr("rowspan") ?? 1);
        if (span > 1) {
          spanning[column] = { lines: lines.at(-1)!, rows: span - 1 };
        }
      }
      return lines;
    });
}

// A table read as one of the kinds of timetable below, if it is one
function readTable(node: AnyNode): TextTree | null {
  if (node.type !== "tag" || node.tagName !== "table") return null;
  const $ = cheerio.load(node);
  const rows = tableRows($);
  return (
    teamGrids(rows) ??
    // Not with cells merged across columns, which can't be lined up
    ($("[colspan]").length ? null : weekdayGrid(rows)) ??
    headedTable(rows)
  );
}

// A timetable drawn in a table or a picture, as lines, if it is one
const readTimetable = (node: AnyNode) => readTable(node) ?? svgWeekGrid(node);

// A timetable grid with weekdays across the top, as one line per class:
// - with times down the side and a class in each filled cell: "Tirsdag
//   16.00-17:00 Børn, begynder"
// - with teams down the side and each cell a time: "Mandag 16.30–17.30 Hold
//   10, Begyndere 6–7 år", then the cell's other lines, its instructors
// - or with each cell giving a class and its time: "Mandag kl. 17:00 - 18:00
//   Børn (fra ca. 5 år), åben for alle grader"
function weekdayGrid([header = [], ...rows]: TableRows): TextTree | null {
  const days = header.map(([day, ...more]) =>
    !more.length && danishWeekDayRE.test(day ?? "") ? day : undefined,
  );
  const isTime = (line: string) => timeRangeRE.test(line);
  const without = (cell: string[], time: string) =>
    cell.filter((line) => line !== time);
  // A cell's classes: its lines as one, or under the halls they're in a class
  // a line: "SAL 4:", "Drager (Slutter 17.45),", "STORE SAL:", "Traner",
  // "Tigre"
  const isHall = (line: string) => /^[^,]{1,20}:$/.test(line);
  const cellClasses = (cell: string[]) =>
    cell.some(isHall)
      ? cell
          .filter((line) => !isHall(line))
          .map((line) => line.replace(/,$/, ""))
      : cell.length
        ? [cell.join(" ")]
        : [];

  let lines: TextTree[] = [];
  if (header.length > 2 && days.slice(1).every(Boolean)) {
    if (rows.every(([time]) => time?.length === 1 && isTime(time[0]))) {
      lines = rows.flatMap(([[time], ...cells]) =>
        cells.flatMap((cell, i) =>
          cellClasses(cell).map((name) => {
            // A class ending before the row does: "Drager (Slutter 17.45)"
            const early =
              /\s*\(slutter (?:kl\.?\s*)?(\d{1,2}[:.]\d{2})\)/i.exec(name);
            const times = early
              ? time.replace(/[–—-]\s*\d{1,2}(?:[:.]\d{2})?/, `-${early[1]}`)
              : time;
            return `${days[i + 1]} ${times} ${name.replace(early?.[0] ?? "", "")}`;
          }),
        ),
      );
    } else if (
      rows.every(
        ([team, ...cells]) =>
          team?.length &&
          // A time on some day, and any others notes: "Se kalenderen og
          // Facebook for aktuelle søndags aktiviteter."
          cells.some((cell) => cell.some(isTime)),
      )
    ) {
      // Each cell a time and maybe its instructors
      lines = rows.flatMap(([team, ...cells]) =>
        cells
          .map((cell, i): TextTree | undefined => {
            const time = cell.find(isTime);
            if (!time) return undefined;
            const line = `${days[i + 1]} ${time} ${team.join(", ")}`;
            const rest = without(cell, time);
            return rest.length ? [line, ...rest] : line;
          })
          .filter((line) => line !== undefined),
      );
    }
  }
  if (
    !lines.length &&
    header.length > 1 &&
    days.every(Boolean) &&
    rows.every((row) => row.every((cell) => !cell.length || cell.some(isTime)))
  ) {
    lines = rows.flatMap((row) =>
      row
        .map((cell, i): TextTree | undefined => {
          const time = cell.find(isTime);
          if (!time) return undefined;
          // Its trainers go on a line of their own: "Træner:", "Laura og Emma"
          const rest = without(cell, time);
          const at = rest.findIndex((line) => /^trænere?:/i.test(line));
          const name = (at < 0 ? rest : rest.slice(0, at))
            .join(", ")
            // "Hvid m. snip 1-4", "+", "Nybegyndere"
            .replace(/, \+, /g, " + ");
          const line = `${days[i]} ${time} ${name}`;
          return at < 0 ? line : [line, rest.slice(at).join(" ")];
        })
        .filter((line) => line !== undefined),
    );
  }
  return lines.length ? (lines as TextTree) : null;
}

// A grid for each team in one table: a row of the team's name and the
// weekdays, "Karate Kids (7-9 år)", "Tirsdag", "Torsdag", "Fredag", "Søndag",
// then rows of which weeks and a time under each day it trains, "Alle uger",
// "17.00-17.45", "17.00-17.45", "", "". As a line per class: "Tirsdag
// 17.00-17.45 Karate Kids (7-9 år)", with weeks other than all in brackets:
// "(lige uger)". Empty rows between the grids are left out
function teamGrids(table: TableRows): TextTree | null {
  const rows = table
    .map((cells) => cells.map((lines) => lines.join(" ")))
    .filter((cells) => cells.some(Boolean));
  const isHeader = ([team, ...days]: string[]) =>
    !!team &&
    !danishWeekDayRE.test(team) &&
    days.length > 1 &&
    days.every(
      (day) => danishWeekDayRE.test(day) && day.split(" ").length === 1,
    );
  if (rows.filter(isHeader).length < 2 || !isHeader(rows[0])) return null;
  const lines: string[] = [];
  let header: string[] = [];
  for (const row of rows) {
    if (isHeader(row)) {
      header = row;
      continue;
    }
    const [weeks, ...cells] = row;
    const note = /^alle\s+uger$/i.test(weeks)
      ? ""
      : ` (${weeks.toLowerCase()})`;
    cells.forEach((cell, i) => {
      if (timeRangeRE.test(cell) && header[i + 1]) {
        lines.push(`${header[i + 1]} ${cell} ${header[0]}${note}`);
      }
    });
  }
  return lines.length ? (lines as TextTree) : null;
}

// A table whose header row names its columns, "Tid", "Hold", "Instruktør",
// and whose class cells give who they're for on lines of their own:
// "Delfiner", "6 - 9 år", "7. kyu". Read cell by cell those lines would head
// the rest, so it's a line per row of its time and class, the lines joined.
// Its instructors go on a line of their own beneath, labelled, and its other
// columns,
// the assistants, are left out. A column for the day leads the line, and
// which weeks it gives other than all go after the class, as the team grids
// write them:
// "Lørdag (Lige uger)", "Kamptræning", "Juniorer", "10,00 - 11,00" ->
// "Lørdag 10,00 - 11,00 Kamptræning, Juniorer (lige uger)". Tables with a
// class a line read as they are
function headedTable([header, ...rows]: TableRows): TextTree | null {
  const column = (name: RegExp) =>
    header?.findIndex((cell) => name.test(cell.join(" "))) ?? -1;
  const time = column(/^(?:tid|tidspunkt|kl\.?)$/i);
  const team = column(/^(?:hold|holdnavn|træning)$/i);
  if (time < 0 || team < 0) return null;
  const day = column(/^dag$/i);
  // A day named once for its rows, "TIRSDAG" and empty cells under it for
  // the rest of Tuesday's: read as they are
  if (day >= 0 && rows.some((row) => !row[day]?.join(""))) return null;
  const instructors = header?.findIndex((cell) =>
    instructorsHeadingRE.test(cell.join(" ")),
  );
  const assistants = column(/^(?:assistent(?:er)?|hjælpere?)$/i);
  // Read here when a team spans lines, or the instructors have a column:
  // a <thead> apart from the rows in <tbody> doesn't head them otherwise
  if (!rows.some((row) => (row[team]?.length ?? 0) > 1) && instructors < 0)
    return null;
  const lines = rows
    .map((row): TextTree => {
      const [, days = "", weeks] =
        /^(.*?)\s*(?:\((?:alle uger|(u?lige uger))\))?$/i.exec(
          row[day]?.join(" ") ?? "",
        ) ?? [];
      const line = [
        days,
        row[time]?.join(" "),
        // A number on a line of its own goes on with the one before: "Børn",
        // "1"
        row[team]?.join(", ").replace(/, (?=\d+(?:,|$))/g, " "),
        weeks && `(${weeks.toLowerCase()})`,
      ]
        .filter(Boolean)
        .join(" ");
      // Under the column's own label: "Instruktør: Kassander/Mellisa", with
      // the assistants beside them: "Sensei Henrik Larsen, Sensei Liselotte"
      const names = [row[instructors], row[assistants]]
        .map((cell) => cell?.join(" "))
        .filter(Boolean)
        .join(", ");
      return line && names && instructors >= 0
        ? [line, `${header[instructors].join(" ")}: ${names}`]
        : line;
    })
    .filter((line) => line.length);
  return lines.length ? (lines as TextTree) : null;
}

// A week drawn in SVG: the days' names across the top, "MAN", "TIR", …,
// and under a day a box for each class, its name and time on lines of their
// own: "Mini Ninja 2", "16.45–17.30". As a line per class: "Mandag
// 16.45–17.30 Mini Ninja 2". A text is in the day whose name it's under, and
// in the smallest box around it; the times down the side are between days
function svgWeekGrid(node: AnyNode): TextTree | null {
  if (node.type !== "tag" || node.tagName !== "svg") return null;
  // Read from the node as it is: loading it into cheerio would take it out
  // of the page being read
  const elements: Element[] = [];
  const collect = (n: AnyNode) => {
    if (n.type !== "tag") return;
    elements.push(n);
    n.children.forEach(collect);
  };
  collect(node);
  const textOf = (n: AnyNode): string =>
    n.type === "text"
      ? n.data
      : "children" in n
        ? n.children.map(textOf).join("")
        : "";
  const at = (el: Element, name: string) => Number(el.attribs[name]);
  const texts = elements
    .filter((el) => el.tagName === "text")
    .map((el) => ({
      x: at(el, "x"),
      y: at(el, "y"),
      text: textOf(el).replace(/\s+/g, " ").trim(),
    }))
    .filter((t) => t.text && Number.isFinite(t.x) && Number.isFinite(t.y));
  const dayOf = (text: string) => {
    const word = text.toLowerCase().replace(/[^\p{L}]/gu, "");
    return weekdayNames.includes(word) || shortDayRE.test(word)
      ? weekdayNames[dayIndex(word)]
      : undefined;
  };
  const days = texts
    .map((t) => ({ ...t, day: dayOf(t.text) }))
    .filter((t) => t.day !== undefined)
    .sort((a, b) => a.x - b.x);
  if (days.length < 3) return null;
  const spacing = Math.min(...days.slice(1).map((d, i) => d.x - days[i].x));
  const boxes = elements
    .filter((el) => el.tagName === "rect")
    .map((el) => ({
      x: at(el, "x"),
      y: at(el, "y"),
      width: at(el, "width"),
      height: at(el, "height"),
    }))
    .filter((r) => [r.x, r.y, r.width, r.height].every(Number.isFinite));
  const boxOf = ({ x, y }: { x: number; y: number }) =>
    boxes
      .filter(
        (r) =>
          x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height,
      )
      .sort((a, b) => a.width * a.height - b.width * b.height)[0];

  const lines: string[] = [];
  for (const { day, x, y } of days) {
    const inBoxes = new Map<object | undefined, string[]>();
    for (const t of texts
      .filter((t) => t.y > y && Math.abs(t.x - x) < spacing / 2)
      .sort((a, b) => a.y - b.y)) {
      const box = boxOf(t);
      inBoxes.set(box, [...(inBoxes.get(box) ?? []), t.text]);
    }
    for (const box of inBoxes.values()) {
      const time = box.find((line) => timeRangeRE.test(line));
      const name = box.filter((line) => line !== time).join(" ");
      if (time) {
        lines.push(`${day![0].toUpperCase()}${day!.slice(1)} ${time} ${name}`);
      }
    }
  }
  return lines.length ? (lines as TextTree) : null;
}

// A Zyro site's embedded HTML, which its script puts in an empty element of
// the embed's id: the page's data gives it, in Astro's encoding of each value
// as [0, value]: {"zxeNTu":[0,{"type":[0,"GridEmbed"],"content":[0,"<div …"]}]}
export function fillEmbeds($: CheerioAPI) {
  const fill = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(fill);
    if (!value || typeof value !== "object") return;
    for (const [id, entry] of Object.entries(value)) {
      const element = Array.isArray(entry) ? entry[1] : undefined;
      if (
        element?.type?.[1] === "GridEmbed" &&
        typeof element.content?.[1] === "string"
      ) {
        $(`[id="${id}"].grid-embed:empty`).html(element.content[1]);
      }
      fill(entry);
    }
  };
  $("astro-island[props]").each((_, island) => {
    const props = $(island).attr("props")!;
    if (!props.includes("GridEmbed")) return;
    try {
      fill(JSON.parse(props));
    } catch {
      // Not data we know
    }
  });
}

// Renders HTML, or a selection of it, to nested lines: inline content joins
// into lines, split on <br>, and block elements nest. Empty blocks are
// dropped, and a block of one item is that item
export function renderTextTree(node: string | ArrayLike<AnyNode>): TextTree[] {
  let roots: AnyNode[];
  if (typeof node === "string") {
    const $ = cheerio.load(node);
    fillEmbeds($);
    roots = [$("body")[0]];
  } else {
    roots = Array.from(node);
  }
  if (!roots.length) return [];
  const hidden = getHiddenNodes(roots[0]);

  function toTree(block: AnyNode): TextTree | null {
    const items: TextTree[] = [];
    let line = "";
    // Whether an inline element started or ended since the last text
    let atElementBoundary = false;

    const flush = () => {
      const text = line
        .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (text) items.push(text);
      line = "";
    };

    const visit = (node: AnyNode) => {
      if (hidden.has(node)) return;
      // A form's choices aren't its page's schedule: a sign-up form's "Vælg
      // hold" with "Børn 6-8 - Onsdag kl. 16-17"
      if (node.type === "tag" && node.tagName === "select") return;
      if (node.type === "text") {
        // Elements laid out side by side without whitespace between them:
        // <span>Onsdag</span><span>18.00—20.00</span>, <b>07.00-08.00</b>7 AM club
        if (
          atElementBoundary &&
          ((/\p{L}$/u.test(line) && /^\d/.test(node.data)) ||
            (/\d$/.test(line) && /^\p{L}/u.test(node.data)) ||
            (/\d[.:]\d\d$/.test(line) && /^\d/.test(node.data)))
        ) {
          line += " ";
        }
        atElementBoundary = false;
        line += node.data;
      } else if (node.type === "tag") {
        const timetable = readTimetable(node);
        if (node.tagName === "br") {
          flush();
        } else if (timetable || isBlockTag(node.tagName)) {
          flush();
          const child = timetable ?? toTree(node);
          if (child !== null) items.push(child);
        } else {
          atElementBoundary = true;
          for (const c of node.children) visit(c);
          atElementBoundary = true;
        }
      }
    };

    if (block.type === "text") visit(block);
    else if ("children" in block) for (const c of block.children) visit(c);
    flush();

    return items.length > 1 ? (items as TextTree) : (items[0] ?? null);
  }

  // A selection that is itself a table or a picture of a week reads as one
  const trees = roots
    .map((root) => readTimetable(root) ?? toTree(root))
    .filter((tree) => tree !== null);
  if (trees.length !== 1) return trees;
  return typeof trees[0] === "string" ? [trees[0]] : trees[0];
}

interface Range {
  min: number | null;
  max: number | null;
}
const isBounded = (range: Range) => range.min !== null || range.max !== null;
// Whether a text gives ages: "Børn 7-14 år", "fra 15 år"
const givesAges = (text: string, options?: ParseClassesOptions) =>
  isBounded(getAgeAndRankFromClassName(text, options).ageRange);

export interface ParsedClass {
  ageRange: Range;
  rankRange: Range;
  nextStart: Date;
  nextEnd: Date;
  weekday: WeekdayStr;
  className: string;
  instructors?: string[];
  // Where it trains, when the page says: "Vesterhavshallen, Ringkøbing"
  location?: string;
  type: "kata" | "kamp" | "stævne" | null;
  // The class's page gives the club's breaks, or its calendar its sessions,
  // so it says when the club is closed
  breaksGiven?: true;
  // The class's page says the club keeps the schools' holidays, which are
  // its municipality's
  keepsSchoolHolidays?: true;
}

export interface ParseClassesOptions {
  // Use this name for every class, for pages that don't name their classes:
  // "mandag fra 18.00 til 19.30 i lokale 1.1"
  className?: string;
  // A name for times the page leaves unnamed: "Søndag træner vi i
  // Præstøhallen" > "Kl 12:30-14:00,"
  unnamed?: string;
  // The team whose own page this is, whose name the classes it names are
  // under: Viborg Kampsport's "Børnehold" page has "Øvede", which is
  // "Børnehold, Øvede", and its unnamed times are the team's
  team?: string;
  // Whether kids grade in mon. Genseiryu clubs don't: their kids' "kyu" is
  // kyu
  monGrades?: boolean;
  // The federation whose belts the club wears, for classes named by their
  // colours: "Voksen (brun/sort bælter)", "KATA (grøn+)"
  federation?: keyof typeof ranksByFederation;
  // The club's age groups, for classes named by them without the ages their
  // page gives elsewhere: "Børnehold" for the club's "Børn 7-14 år"
  ages?: AgeGroups;
  // The club keeps the schools' holidays, as its page says when its classes
  // come from a calendar that doesn't: Vordingborg Karateklub's "Ferieperioden
  // i træningen følger folkeskolens feriekalender"
  keepsSchoolHolidays?: true;
}
type BeltScale = readonly { index: number; colors: readonly string[] }[];

// Headings that introduce a schedule rather than name a class, and the
// navigation that ends up above everything
const genericHeadings = new Set(
  `træningstider, trænings tider, træningstid, træningsskema, tider, hold,
  vores hold, holdoversigt, holdplan, skema, priser, sted, tid og sted,
  hold og tider, hold og træningstider, hold og kontingent, hold og priser, træning og tider,
  trænings- og holdplan, pris, tilmelding, tilmeldning, prøvetime og tilmelding,
  tider og priser, schedule, timetable, training times, location,
  åbningstider, åbningstid, skip to content, skip to main content, spring til indhold, gå til indhold,
  videre til indhold, hop til indhold, hop til indholdet, spring til hovedindhold,
  gå til hovedindhold, videre til hovedindhold, kontingent, sæson, seneste nyt,
  tider og instruktører, skema med holdtider, hvornår, hvor, hvem, hvad,
  praktisk information, praktisk info, praktiske oplysninger`.split(/\s*,\s*/),
);
// Also with a date: "Træningstider gældende fra 2/9-2019", "Trænings- og
// holdplan for sæsonen 26/27", and the season alone: "SÆSON 26/27"
const isGenericHeading = (text: string) =>
  /^sæson(?:en)?\s+\d/i.test(text) ||
  // A page's greeting: "Velkommen til Herning Karate Klub"
  /^velkommen\b/i.test(text) ||
  // The word for instructors alone, over a list of them: "Trænere"
  instructorsHeadingRE.test(text.replace(/[.:]+$/, "")) ||
  // …or with a year: "EFTERÅR 2026"
  /^(?:forår|efterår|sommer|vinter)\s+\d{4}\b/i.test(text) ||
  genericHeadings.has(
    text
      .toLowerCase()
      // New ones, from a date: "Nye træningstider gældende fra 12. august
      // 2024:"
      .replace(/^nye\s+/, "")
      // …or asked: "Hvornår?"
      .replace(/[:?]$/, "")
      .replace(
        /\s+(?:(?:gældende\s+)?(?:fra|pr\.?|per)|for\s+sæsonen)\s+\d[\d/.\-\s]*(?:\p{L}+\s+\d{4})?$/u,
        "",
      ),
  );

// Instructors' titles, also plural for several: "Senseis Martin og Jan", and
// Shuri-ryu's assistants: "Shusenshi Kim"
const titles =
  "senseis?|senpais?|senpeis?|sempais?|shihan|hanshi|kyoshi|renshi|shusenshi";
// "Sensei A og Senpai B", "Instruktør: A, B", "Forskellige instruktører"
const parseInstructors = (line: string): string[] | null => {
  // Names before a shared title: "Henrik Sensei", "Phu & Flemming Senpai"
  const titledAfter = new RegExp(
    `^(\\p{Lu}[\\p{L}-]*(?:\\s*(?:&|,|og)\\s*\\p{Lu}[\\p{L}-]*)*)\\s+(${titles})$`,
    "iu",
  ).exec(line);
  if (titledAfter) {
    return titledAfter[1]
      .split(/\s*(?:&|,|\bog\b)\s*/)
      .map((name) => `${name} ${titledAfter[2]}`);
  }
  // …or the one a class is with, titled: "Med Jesper sensei", "Med Sensei
  // Thor"
  const titled = `(?:${titles}|${titles.replace(/(^|\|)(\w)/g, (_, bar: string, letter: string) => bar + letter.toUpperCase())})`;
  const withOne = new RegExp(
    `^[Mm]ed\\s+(\\p{Lu}[\\p{L}-]*\\s+${titled}|${titled}\\s+\\p{Lu}[\\p{L}-]*(?:\\s+\\p{Lu}[\\p{L}-]*)?)$`,
    "u",
  ).exec(line)?.[1];
  if (withOne) return [withOne];
  // …or names said to teach: "Morten Beck er træner", "Morten Beck og Dan
  // Kaa er trænere"
  const said = new RegExp(
    `^(\\p{Lu}[\\p{L}.-]*(?:\\s*(?:,|&|og|\\s)\\s*\\p{Lu}[\\p{L}.-]*)*)\\s+er\\s+(?:${instructorWords})\\.?$`,
    "u",
  ).exec(line)?.[1];
  if (said) return splitInstructors(said);
  // …or listed under a label, also after the room or by their role
  const listed = listedInstructorsRE.exec(line)?.[1];
  // Names, not the links under a menu's "Instruktører": "Starte til karate",
  // "Om karate", "Træningstider"
  const labeled =
    listed &&
    !splitInstructors(listed).some(
      (name) =>
        new RegExp(`(?:^|\\s)(?!(?:${titles})\\b)\\p{Ll}{3,}`, "u").test(
          name,
        ) || isGenericHeading(name),
    )
      ? listed
      : undefined;
  // A title before a capitalised name ("Senpai hold" is a class), or
  // "Forskellige instruktører", but not a heading: "Vores andre instruktører"
  const initial = new RegExp(`^(?:${titles})\\s+(\\S)`, "i").exec(line)?.[1];
  // …nor a sentence about them: "Sensei Bardur er klubbens chefinstruktør."
  const sentence = new RegExp(
    `(?:^|\\s)(?!(?:${titles}|og|eller|and|or|von|van|der|den|del)\\b)\\p{Ll}{3,}`,
    "u",
  ).test(line);
  return labeled ||
    (initial && initial !== initial.toLowerCase() && !sentence) ||
    /^(?:forskellige|skiftende)\s+instruktører$/i.test(line)
    ? splitInstructors(labeled ?? line)
    : null;
};
// Names split by commas and the like, or by a title starting the next one:
// "Sensei Henrik Sensei Liselotte"
const instructorSplitRE = new RegExp(
  `\\s*[,/|]\\s*|\\s+(?:og|eller|and|or|&)\\s+|\\s+(?=(?:${titles}|${titles.replace(
    /(^|\|)(\w)/g,
    (_, bar: string, letter: string) => bar + letter.toUpperCase(),
  )})\\s+\\p{Lu})`,
  "u",
);
const splitInstructors = (names: string) =>
  names
    // A full stop ends the sentence, unless it's an initial: "Senpai Per A."
    .replace(/(?<!\b\p{L})\.$/u, "")
    .split(instructorSplitRE)
    .map((name) => name.trim())
    // …and not the word for them: "Børneholdinstruktører", "Instruktørteam"
    .filter(
      (name) => name && !/^\p{L}*(?:instruktør|træner)\p{L}*$/iu.test(name),
    )
    // A plural title is each name's it covers: "Sempais Mette & JC" are
    // "Sempai Mette" and "Sempai JC"
    .map((name, i, names) => {
      const plural = names
        .slice(0, i + 1)
        .findLast((other) => titledRE.test(other));
      const title = plural && /^(\p{L}+)s\s/u.exec(plural)?.[1];
      if (!title || !/^(?:sensei|senpai|senpei|sempai)$/i.test(title)) {
        return name;
      }
      return titledRE.test(name)
        ? name.replace(/^(\p{L}+)s(?=\s)/u, "$1")
        : `${title} ${name}`;
    });
// A name with its title: "Sensei Morten", "Sempais Mette"
const titledRE = new RegExp(`^(?:${titles})\\s`, "iu");

// A price or fees: "500 kr./halvårligt", "Kontingent pr. sæson (Januar-Juni
// 2027): 900,- kr.", "I alt: 1100,- kr."
const feeRE = /(?:^|\s)kr\.|\d(?:,-)?\s*kr\b|^kontingent\b|^i alt\b/i;

// Who teaches, as a label or a column's heading: "Instruktører", "Træner"
const instructorWords = "instruktør(?:er)?|undervisere?|trænere?";
const instructorsHeadingRE = new RegExp(`^(?:${instructorWords})$`, "i");
// …listed under it, also after the room: "Dojo 2 Instruktører: Amanda
// Hesselberg / Vera Hansen", "Dojo: 2 Instruktører: …", "Dojo 1 + 3
// Instruktører: …", and by their role: "Ansvarlig træner: Michelle
// Holmkjær", "Hjælpetræner: Isabell og Emil", "Cheftræner: Allan Kjærsgaard",
// "Involverede trænere: Brian Jensen og Carsten Alberg"
const listedInstructorsRE = new RegExp(
  `^(?:(?:dojo|sal|lokale)\\b:?\\s*\\d+(?:\\s*\\+\\s*\\d+)*\\s+)?(?:(?:ansvarlige?|involverede)\\s+|chef|hjælpe)?(?:${instructorWords})\\s*:\\s*(.+)$`,
  "i",
);
// The names in a list of instructors under their heading, past each one's
// grade and role: "Ole Nielsen, 7.Dan Karate", "Jens Christensen. Karate",
// ["Wolfgang Sensei, 7. dan jka", "Klubbens chefinstruktør"]
const listedNames = (entry: TextTree): string[] | undefined => {
  if (typeof entry === "string") {
    const [, name, grade] = /^(.+?)(?:[,.]\s*(.+))?$/.exec(entry) ?? [];
    if (grade && !/^(?:\d+\.\s*(?:dan|kyu)|karate|jiu-jitsu)\b/i.test(grade)) {
      return;
    }
    return name && /^\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+){1,3}$/u.test(name)
      ? [name]
      : undefined;
  }
  const names = entry.map(listedNames);
  if (names.every((found) => found)) return names.flat() as string[];
  const [name, role, ...rest] = entry;
  return !rest.length &&
    typeof role === "string" &&
    new RegExp(instructorWords, "i").test(role)
    ? listedNames(name)
    : undefined;
};
// Labels a card's rows start with, but not names: "Træning", "Hold"
const rowLabels = `tid|tider|tidspunkt|grad|grader|niveau|alder|sted|dage?|${instructorWords}`;
const rowLabelRE = new RegExp(
  `^(?:${rowLabels}|dage\\s*(?:&|og)\\s*tider)$`,
  "i",
);
// Labels never naming a class: "Tid:", "Tid: Mandag kl. 17-18", "Dojo.:"
// Where a team trains, as a label: "Dojo.:", "Træningssted:", "Sted:"
const placeLabelRE = /^(?:dojo|træningssted|sted)\.?\s*:$/i;
// …and with the place: "Dojo.: - Kraftværket, Videbæk", "Sted: Hallen"
const placeRE = /^(?:dojo|træningssted|sted)\.?\s*:\s*(?:[-–•*]\s+)?(\S.*)$/i;
const knownLabelRE = new RegExp(
  `^(?:${rowLabels}|pris|hvornår|hvor|(?:hjælpe|chef)trænere?|træning|adresse|kontakt|dojo)\\.?$`,
  "i",
);
// Several sentences, or very long: a note, not schedule data. A full stop
// after a number or an initial doesn't end a sentence: "Hold 1. Lille
// børnehold", "Tonny N. Sensei". A note in brackets doesn't make a class's
// line long: "kl.: 10.00 - 12.00 Fællestræning - For alle - (Undervisning på
// skift alle instruktører - åbnes op til TKD arena – 410 m2)"
// Not for what's in brackets: "BØRNEHOLDET (Børn 8 – 14 år. Nybegyndere og
// øvede)", nor a full stop before the class's weekdays: "- Ninja kids 3-5
// år. Tirsdag og Torsdag 18:00 - 19:00"
const isProse = (line: string) => {
  const outside = line.replace(/\s*\([^)]*\)/g, "");
  return (
    outside.length > 120 ||
    /(?<!\b(?:\d+|\p{Lu}))[.!?]\s+(?!\p{L}+dag\b)[A-ZÆØÅ]/u.test(outside)
  );
};
// Only something in brackets: "(opvarming fra 19:00)"
const isNote = (text: string) => /^\(.*\)$/.test(text);

// What's left of a line once its weekdays and times are removed names a
// class, unless it's one of these
const notNames: ((rest: string, line: string, timed: boolean) => boolean)[] = [
  // A table's column labels: "Dag", "Tid"
  (rest) => /^(?:dag|dage|ugedag|tid|tidspunkt)$/i.test(rest),
  // Labels: "Alder: 10-13 år", "Pris: …", "Alder fra 6 -10 år". Beside a
  // time only a known one is: "Nybegyndere: kl. 18.00-19.00 Onsdag" names
  // its class, and on its own, "Voksentræning:" introduces one
  (_, line, timed) => {
    const [, label, value] = /^([a-zæøå][^\s:]*):\s*(\S?)/i.exec(line) ?? [];
    // …but a team given its ages is named: "Børnehold: Alder 7 – 12 år",
    // "MINIPUT: Børn mellem 5 og 7 år:"
    const aged = !!label && givesAges(line.slice(label.length + 1));
    return (
      // …and a label of two words: "Dage & tider: Man+ons 17-18"
      /^(?:alder\b|dage\s*(?:&|og)\s*tider:)/i.test(line) ||
      (!!label && (knownLabelRE.test(label) || (!timed && !!value && !aged)))
    );
  },
  // Descriptive sentences: "Vi fokuserer særligt på kata.", "Forældre skal
  // træne sammen med deres børn.", "Der er tre separate hold som træner:",
  // "For alle børn i aldersgruppen 7 – 9 år.", and long ones: "På vores
  // voksenhold er der plads til alle, også selvom man har et par
  // skavanker.", but not a name with a full stop: "Træning
  // for 9. kyu.", "CROSSGYM & Cardio.", "Begynderhold for børn (Nybegynder –
  // 9. mon kyu II), fra 8 år."
  (_, line, timed) =>
    !timed &&
    (/^(?:vi|der|det|dette|denne|disse|holdet|du|man|her|hvis|når|for (?:alle|voksne|børn|unge|kids))\b.*[a-zæøå][.:]$|\b(?:skal|kan|må)\b.*[a-zæøå]\.$/i.test(
      line,
    ) ||
      /^(?:[^\s\d()]+\s+){7}[^\d()]*[a-zæøå]\.$/.test(line)),
  // …and who a team is for, in a clause without its full stop: "For alle der
  // fyldt 18 år"
  (_, line, timed) =>
    !timed && /^for (?:alle|voksne|børn|unge|kids),? (?:der|som)\b/i.test(line),
  // A card's number: "01", "02"
  (_, line) => /^\d{1,2}$/.test(line),
  // Notes: "(opvarming fra 19:00)"
  (rest) => isNote(rest),
  // Notes for new members: "Nye medlemmer starter også på Ungdom 1"
  (rest) => /^nye medlemmer\b/i.test(rest),
  // Who a team is for, as a phrase of its own: "Højtgraduerede
  // ungdomskæmpere samt talentcenterkæmpere."
  (_, line, timed) =>
    !timed && /^\p{Lu}\p{Ll}+(?:\s+\p{Ll}+){3,}\.$/u.test(line),
  // A team's ages, told: "Aldersgruppen på Kids/Børnehold er fra 5-7 år",
  // "På voksenholdet er aldersgruppen fra 14 år og opefter"
  (rest) => /\baldersgruppen\b/i.test(rest),
  // Links: "Se alle kommende aktiviteter", "Læs mere om holdet", "Klik her
  // for tilmelding prøvetime og indmeldelse"
  (rest) => /^(?:(?:se|læs)\s+(?:alle|mere)|klik her)\b/i.test(rest),
  // Places left on a team: "KARATE+ (Plads til 1 medlem på KIDS 2)"
  (rest) => /\bplads til \d+ medlem/i.test(rest),
  // Venues: "Faxehallen Hallen", "VUC Hallen", "Faxehallerne (Den lille
  // gymnastiksal)", "— sal 1", "Ørbæk Midtpunkt, Hal 2"
  (rest) =>
    /hall(?:en|erne)\b|gymnastiksal|skolen\b|salen\b|huset\b|\b(?:sal|hal|dojo)\s*\d/i.test(
      rest,
    ),
  // What's left of a sentence: "mødes Junior holdet". Names start with a
  // capital or a digit
  (rest, line) => /^[a-zæøå]/.test(rest) && rest !== line,
  // A sentence running on to the next line: "I nogle perioder kan der være
  // træning på"
  // (not inside a note: "Kata træning (kom 15 min før til"), and only a
  // lowercase "i": "Karate Kids I" is a team
  (_, line) => {
    const text = line.replace(/\s*\([^)]*$/, "");
    return /\s(?:på|ved|hos|til|med)$/i.test(text) || /\si$/.test(text);
  },
  // An address: "Lindehøjskolen, Borgerdiget 105, 2730 Herlev"
  (rest) => /\b\d{4}\s+\p{Lu}\p{Ll}/u.test(rest),
  // Contact details: "john.lindevang@live.dk"
  (rest) => /\S@\S/.test(rest),
  // Opening hours closed that day: "Lukket"
  (rest) => /^lukket$/i.test(rest),
  // Offers and welcomes: "Gratis ekstra træning for medlemmer", "Medlemmer fra
  // andre Shotokan klubber er velkomne" (but not a class's "forældre
  // velkomne"), and taking new members: "Vi optager løbende nye medlemmer
  // på voksenholdet (fra 15 år), træning er"
  (rest) => /^gratis\b|\ber velkomn|\boptager\b/i.test(rest),
  // Notes on joining: "Efter aftale med instruktør", "Kampudstyr
  // obligatorisk (tandbeskytter og kamphandsker)"
  (rest) => /^(?:efter aftale|\p{L}+ obligatorisk)\b/iu.test(rest),
  // A price, a season or an instructor's role, in the columns beside a
  // team's time: "500 kr./halvårligt", "kr. 700,-", "10 august 2026 til
  // medio juni 2027", "Uge 34 til 1 juni", "fra den 12/8-26 til den
  // 16/12-26", "TRÆNINGSTIDERNE FRA DEN 6/1-2027 TIL DEN 24/6-2027:",
  // "Chefinstruktør"
  // …and a team's fees, under its times: "Kontingent pr. sæson (Januar-Juni
  // 2027): 900,- kr.", "I alt: 1100,- kr."
  (rest) => feeRE.test(rest) || /,-$/.test(rest),
  (rest) =>
    /^(?:fra\s+)?(?:\d{1,2}\.?\s*(?:jan|feb|mar|apr|maj|jun|jul|aug|sep|okt|nov|dec)\p{L}*|\d{1,2}\/\d{1,2})\s+\d{4}\b|^uge\s+\d+\s+til\b|\btil\s+medio\b|(?:^|\bfra\s+)(?:den\s+)?\d{1,2}\/\d{1,2}(?:-\d{2,4})?\s+til\s+(?:den\s+)?\d{1,2}\/\d{1,2}/iu.test(
      rest,
    ),
  (rest) => /^(?:chef|hjælpe)?instruktør$/i.test(rest),
  // A team's availability, as a booking page shows it before the team's
  // name: "Prøvetime mulig", "Få pladser", "Venteliste", "Udsolgt"
  (rest) =>
    /^(?:prøvetime mulig|få pladser|ledige pladser|ledig|venteliste|udsolgt)$/i.test(
      rest,
    ),
  // Announcements: "NYE HOLD STARTER NU:"
  (rest) => /\bstarter nu\b/i.test(rest),
];

// A line's time ranges, not ages or grades, "4 – 10 år", "2-3. kyu", "5-8/10
// år", though a range ending in minutes is a time before a grade: "18.30-20.00
// Dan-grader". Nor how often: "Minibudo (1-2 gang om ugen)", nor a team's code:
// "Prøvetræning | 4-5", nor dates: "JULEFERIE FRA 17/12-26 – 6/1-27", nor
// weeks: "Uge 52-53 | Juleferie"
const timeRangesIn = (line: string) =>
  [...line.matchAll(timeRangesRE)].filter(
    (m) =>
      Number(m[1]) <= 24 &&
      Number(m[3]) <= 24 &&
      !(
        !m[2] &&
        !m[4] &&
        /(?<!lige\s+)\buger?\s*$/i.test(line.slice(0, m.index))
      ) &&
      !/^(?:\/\d+)?[.-]?\s*(?:år|(?:years?|yrs?|gange?)\b)/i.test(
        line.slice(m.index + m[0].length),
      ) &&
      !(
        !m[4] &&
        /^[.-]?\s*(?:kyu|mon|dan)\b/i.test(line.slice(m.index + m[0].length))
      ) &&
      !line.slice(0, m.index).endsWith("/") &&
      !/\|\s*$/.test(line.slice(0, m.index)) &&
      !line.slice(m.index + m[0].length).startsWith("/"),
  );

// The line's time: its first time range that isn't an age or grade range
// ("4 – 10 år", "2-3. kyu"), or else a start time beside a weekday, "onsdag
// kl 19:00 i VUC Hallen", which ends as it starts until the page's usual
// length is known
function findTime(line: string, now: Date) {
  const [range] = timeRangesIn(line);
  const startOnly =
    range || !danishWeekDayRE.test(line)
      ? null
      : /\bkl\.?\s*(\d{1,2}[:.]\d{2})\b/i.exec(line);
  const match = range ?? startOnly;
  const timeRange =
    match &&
    safeParseTimeRange(range ? range[0] : `${match[1]}-${match[1]}`, now);
  if (!match || !timeRange || (range && timeRange.end <= timeRange.start)) {
    return undefined;
  }
  return { timeRange, start: match.index, end: match.index + match[0].length };
}

// Weekdays in a row, with what joins them: "Tirsdag:", "– Mandag og Onsdag",
// "mandag+onsdag" (but not the "+" of "+35 HOLDET")
const daysRun = `(?:[\\s,/&–-]|\\+(?=[a-zæøå])|\\b(?:og|samt|hver|kl)\\b\\.?|${danishWeekDayRE.source}:?)*`;
const leadingDaysRE = new RegExp(`^${daysRun}`, "i");
const trailingDaysRE = new RegExp(`${daysRun}$`, "i");

const datedWeekdayRE = new RegExp(
  `\\b(?:${weekdayNames.join("|")})\\s+(?:d\\.|den)?\\s*\\d{1,2}\\/\\d{1,2}\\b`,
  "iu",
);

// …or with its date written out: "Onsdag den 2. december: graduering", also
// further into the line: "Åbent hus i klubben onsdag d. 13. August 2025"
const datedDayRE = /(?<!\p{L})\p{L}+dag\s+(?:den|d\.)\s*\d{1,2}\./iu;

const capitalise = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

// What one line of a schedule says on its own. How lines combine, with the
// headings above them and the classes around them, is up to visit
function readLine(entry: string, now: Date) {
  const withRanges = withDashedRanges(entry);
  // What a team does for now is a note, not its name or schedule: "Børn
  // (8-17 år) øvede Pt. fællestræning med voksne øvede". Who it trains with
  // is kept, to give it that team's times
  const trainsWith = /\s+pt\.\s+fællestræning med\s+(.+?)\.?$/i.exec(
    withRanges,
  )?.[1];
  // So is a notice: "Begyndere (10. kyu/hvidt bælte) OBS! Kræver ikke
  // tilmelding", "OBS! Lukket for flere tilmeldinger!"
  // …and the team a class is shared with, which lists it too: "Kata træning
  // fælles med voksenholdet" on the children's team, and "… fælles med
  // børneholdet" on the adults'
  // A label of times before the schedule names nothing: "Træningstid: mandag
  // og fredag kl. 17.15-20.15 i Minihallen"
  const item = withRanges
    .replace(
      /\s+pt\.\s.*$|\s*\bOBS!.*$|\s+fælles med [^\s(]+(?=\s*(?:\(|$))/i,
      "",
    )
    .replace(/^træningstid(?:er)?\s*:\s*(?=\p{L}+dag|kl\b|\d)/iu, "");

  // "Børn 1 - 5+6år" (where "1 - 5" isn't a time)
  const keyMatch = /^(\p{L}[^:]*?)\s+[-–]\s+(\S.*)$/u.exec(item);
  const team = keyMatch
    ? { name: keyMatch[1], description: keyMatch[2] }
    : undefined;

  // …not a room's instructors: "Dojo: 2 Instruktører: Mira Altschul"
  const place = !listedInstructorsRE.test(item) && placeRE.exec(item)?.[1];
  if (place) return { team: undefined, place };

  const onlyInstructors = parseInstructors(item);
  // …none, only the word for them: "Instruktører: Børneholdinstruktører"
  if (onlyInstructors && !onlyInstructors.length) {
    return { team, ignored: true };
  }
  if (onlyInstructors) return { team, onlyInstructors };
  // …or listed with the team they teach: "- Sempai Dan Faurskov Poulsen -
  // Børnehold", "- Sensei Elias Uhrskov Rosenbæk"
  const listed = /^[-–•*]\s+(.+?)(?:\s+[-–]\s+(\p{Lu}.*))?$/u.exec(item);
  const listedInstructors = listed && parseInstructors(listed[1]);
  if (listedInstructors?.length) {
    return {
      team,
      onlyInstructors: listedInstructors,
      instructorsTeam: listed![2],
    };
  }

  // A page's title run into its author and the time it was posted says
  // nothing, neither a name nor ages: "Træningstideradmin
  // 2020-08-21T23:37:56+02:00"
  if (/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)?$/.test(item)) {
    return {};
  }
  // …nor does a weekday with its date, a day's event rather than a weekly
  // class: "UGE 50 Onsdag 9/12 18.00-20.00", "UGE 42 ONSDAG D. 14/10"
  if (datedWeekdayRE.test(item)) return {};

  const time = findTime(item, now);
  // Text after the time as its own sentence names the instructors:
  // "kl. 18.30 - 20.00. Senpai Leif / Ulrik", unless it's what the class is:
  // "Kl. 16.45 – 17.45. Begynder 10-8 kyu (Dojo 2)". After a bar, only
  // titled names are: "Tirsdag 17:00-18:00 | Shusenshi Kim/ Shusenshi
  // Josephine", but not "17.30 - 18.30 | Ungdomsholdet"
  const afterStop = time && /^\.\s+(\S.*)$/.exec(item.slice(time.end))?.[1];
  const afterBar = time && /^\s*\|\s+(\S.*)$/.exec(item.slice(time.end))?.[1];
  // A word after the time and a comma, in lower case, is what the class of
  // the team above does then: "Lørdag 09.30-10.30, mobilitet"
  const afterComma = time && /^,\s*\p{Ll}+$/u.test(item.slice(time.end).trim());
  const trailing =
    afterStop &&
    (parseInstructors(afterStop) ||
      !/\d|\(|begynd|øve|\bnye\b|\balle\b|\bkyu\b|\bdan\b/i.test(afterStop))
      ? afterStop
      : afterBar && parseInstructors(afterBar)
        ? afterBar
        : undefined;
  let line = time && trailing ? item.slice(0, time.end) : item;
  if (time && !isProse(line)) {
    line =
      line.slice(0, time.end) +
      line
        .slice(time.end)
        // A sentence after the time is a note: "Mandag 16:30–17:30 Optagelse
        // foregår onsdage 17.15 - 18.00", "… Voksen – alle grader Der er et
        // voksenhold …."
        .replace(
          /\s+\p{Lu}\p{Ll}+\s+(?:foregår|er|kan|skal|bliver|holdes)\b.*$/u,
          "",
        )
        // …and one saying who the time is for names the class: "Kl 18.00 –
        // kl 19.00 er for alle grader."
        .replace(/^\s*er\s+for\s+(.+?)\.?$/i, " $1");
  }
  // A venue ("… @Bokselokalet, Nørrebrohallen", or "@Rört" on its own)
  // isn't part of the class
  line = line.replace(/(?:^|\s)@\S.*$/, "").trim();
  // A class that isn't running: "Mandag kl. 17:00 til 18:00 – midlertidigt
  // lukket", a note: "(mandage og onsdage fra 16.30 - 18.30)", opening
  // hours: "hverdage 17.00-18.00", or a sentence, by its word order:
  // "Henvendelse i klubben er det på tirsdage kl. 18:15", "Voksne kan også
  // træne mandag 17.30 - 19.00", "Du skal møde i Dojoen kl. 11, hvor du selv
  // varmer op", a remark: "BEMÆRK: 3 & 4 årige kan kun deltage på
  // familieholdet søndag 11.45-12.30.", or a day's date:
  // "Onsdag den 2. december: graduering for de små ninjaer fra kl. 17-18",
  // nor one not running: "Karabata - Kredsløbstræning - Ikke aktivt", one on
  // dates to come: "Følgende torsdage 17.30 - 21.00 - Datoer kommer senere",
  // or a break: "kl.: 12.00 - 13.00 Pause", or a sentence opening on what
  // there is: "Der er fællestræning for alle Kidshold om lørdagen kl.
  // 9.30-10.00", "Der trænes ofte med Eliteteamet", or the venue's opening
  // hours: "For personlige og telefoniske henvendelser: Mandag – torsdag: kl.
  // 17.00 – 20.00", "Mulighed for omklædning og bad er følgende: …",
  // "Receptionens vejledende* åbningstid er mandag, …", but not their heading,
  // "Åbningstider", which ends the section above it
  if (
    !line ||
    (/\bhenvendelser\b|åbningstid|\bomklædning\b/i.test(line) &&
      !isGenericHeading(line)) ||
    datedDayRE.test(line) ||
    /\bikke aktivt?$|\bdatoer kommer senere\b|\d\s+pause$|^det\s+er\s|^der\s+(?=[a-zæøå])/i.test(
      line,
    ) ||
    /\bmidlertidigt lukket\b|\baflyst\b|\bhverdage\b|\b(?:er|kan|skal|må|vil)\s+(?:(?:det|der|du|man|vi|de)\b|også\s)|^(?:du|man|vi)\s+(?:skal|kan|må|bør)\b|^(?:bemærk|obs|nb)\b/i.test(
      line,
    ) ||
    isNote(line)
  ) {
    return { team, ignored: true };
  }
  // …nor a contact: a role in the club before a name, "Formand René Madsen",
  // or a phone number on its own, "4975 0255", "Tlf. +45 12 34 56 78"
  if (
    /^(?:(?:næst|bestyrelses)?formand|kasserer|sekretær|bestyrelsesmedlem|kontaktperson)\b:?\s+\p{Lu}/iu.test(
      line,
    ) ||
    /^(?:(?:tlf|telefon|mobil)\.?:?\s*)?(?:\+45\s*)?\d{2}\s?\d{2}\s?\d{2}\s?\d{2}$/i.test(
      line,
    )
  ) {
    return { team, ignored: true };
  }

  // "Fight class with Senpai Kristoffer"
  const withMatch = /\s+(?:with|med)\s+(.+)$/i.exec(line);
  const withInstructors = withMatch && parseInstructors(withMatch[1]);
  if (withMatch && withInstructors) line = line.slice(0, withMatch.index);
  const instructors = trailing
    ? (parseInstructors(trailing) ?? splitInstructors(trailing))
    : (withInstructors ?? undefined);

  if (isProse(line)) return { team, ignored: true };

  // Whatever is left after removing the schedule names the class: "Børn kl.
  // 17–18" -> "Børn". Its weekdays lead the line or the time, "Voksne træner
  // mandag og torsdag kl. 18-19", or follow right after the time, unless
  // they came before it: "Friday 16:15-18:45 – Friday Fight". Other weekdays
  // are the name's, "Kamphold torsdag", "sidste tirsdag i måneden", for the
  // page to leave out where they repeat the day
  const [beforeTime, afterTime] = time
    ? [line.slice(0, time.start), line.slice(time.end)]
    : [line, ""];
  // A level in brackets right after the time: "Mandag kl. 17.00-19.00
  // (øvet)", "Mandag 18.30- 20.00 (Voksen farvet bælter)", of the team named
  // before it, if any: "Juniorer træner Onsdag kl. 17.30-19.00 (begynder)".
  // Not a room, "17.00 - 18.00 (dojo A)", or a pointer: "(se
  // træningsplanen)"
  const bracketed = /^\s*\(([^()\d]+)\)$/
    .exec(afterTime)?.[1]
    .trim()
    .replace(/^(?:se\s.*|.*\b(?:dojo|sal|hal(?:len)?)\b.*)$/i, "");
  const before = beforeTime.replace(leadingDaysRE, "");
  const nameWith = (after: string) =>
    ((time ? before.replace(trailingDaysRE, "") : before) + " " + after)
      .replace(/\s+/g, " ")
      // Connectors left dangling once weekdays and times are removed:
      // "Voksne træner mandag og torsdag kl. 18-19" -> "Voksne træner og"
      // Brackets emptied by it: "Kamptræning (lørdag 10:00 - 11:30)"
      .replace(/\s*\(\s*[,/&]?\s*\)/g, "")
      // A note after the name: "Voksne/Børn Alle grader: børn vurderes
      // individuelt for modenhed", but not a name after the schedule:
      // "Mandag kl. 17.30-18.30: nye og let øvede – 8-7 kyu"
      .replace(/(\p{L}|\))\s*:\s+[a-zæøå].*$/u, "$1")
      // …but a note in brackets stays, without the colon: "Kata - voksen
      // (Øvede) (fra 18 år): lørdag kl. 09:30–11:00 (lige uger).", "Elite &
      // Talent: (åben for talenter og landsholdsudøvere)"
      .replace(/\s*:\s*(?=\([^()]*\)\.?$)/, " ")
      // …or after a bar or an asterisk: "Kamphold | Træning med henblik på
      // deltagelse i kumite", "Avanceret Kata *Deltagelse efter aftale", but
      // not a bar between the time and the name: "16.30 - 17.30 | Børn, 10.
      // kyu"
      .replace(/(?<=\S)\s+(?:\|\s|\*).*$/, "")
      // …and a label of times before the team's name: "Træningstider
      // begyndere: Tirsdag og torsdag kl. 17:30-18:15"
      .replace(
        /^(?:[\s:,.–/&|-]|(?:og|samt|hver|træner|træningstid(?:er)?(?=\s+[a-zæøå]))\b)+/i,
        "",
      )
      // …and a lowercase "i" left before the weekdays: "Karate i mandag
      // 17-18", but not "Karate Kids I"
      .replace(/\s+i\s*$/, "")
      .replace(
        /(?:[\s:,.–/&-]|\b(?:og|samt|hver|træner|foregår|på|om|fra)\b)+$/i,
        "",
      )
      // A note running on to the next line: "Kata træning (kom 15 min før til"
      .replace(/\s*\([^)]*$/, "")
      // The room: "Begynder (Dojo 2)", "Børnehold (lille sal i stueetagen)",
      // "VOKSEN 10. kyu-Dan, Dojo 1+2", "Multisal 2 - Miniputter (6-7 år)",
      // "Kata B (for 9-15-årige) Dojo B", "Sortbæltetræning i klubbens dojo",
      // and a hall named after the time: "Torsdag, Stævneholdet 17.30-19.30 i
      // Vestamagerhallen", or a room ending the name: "Voksen (ca. 15 år og
      // opefter) Stor sal", "Fri træning for alle Lille sal", and a venue by
      // its street address: "20:00-22:00 – Langelinieskole, Holsteingade 41,
      // Østerbro"
      .replace(
        /(?:^|\s*[–-]\s*|\s+)[^,–]*,\s*[a-zæøåé.]+(?:gade|vej|allé|alle|plads|stræde|torv|boulevard)\s+\d+[a-z]?\b.*$|\s+(?:stor|store|lille)\s+sal(?:en)?$|\s*\([^)]*\b(?:dojo|sal|hal(?:len)?)\b[^)]*\)|\s*\bi\s+(?:klubbens|vores)\s+(?:dojo|sal|hal(?:len)?)\b|\s+i\s+[a-zæøå-]*(?:hallen|salen)$|,?\s*\bdojo\s+(?:[a-z]|\d+(?:\+\d+)?)\b|^(?:multi)?(?:sal|dojo)\s*\d+\s*[-–]\s*/gi,
        "",
      )
      .trim();
  // The team is a name, not a sentence: "Herefter er der instruktørmøde kl.
  // 19.30 - 21.00 (senest)"
  const leveled = bracketed ? nameWith("") : "";
  const levelOf =
    leveled && leveled.split(" ").length <= 3 ? leveled : undefined;
  const level = bracketed && (!leveled || levelOf) ? bracketed : undefined;
  // On its own, one word names its class: "Lørdag: 10:00 - 11:00
  // (kamptræning)". Longer, it's a level only beside its team (see visit):
  // "Onsdag 16.15-17.15 (hold I)" under "Mini (5-7 år)" is "Mini (5-7 år),
  // Hold I"
  let rest = !level
    ? nameWith(
        danishWeekDayRE.test(beforeTime)
          ? afterTime
          : afterTime.replace(leadingDaysRE, ""),
      )
    : levelOf
      ? `${levelOf}, ${capitalise(level)}`
      : /^\p{L}+$/u.test(level)
        ? level
        : "";
  // A name right after the schedule is a name, not what's left of a
  // sentence: "Mandag kl. 17.30-18.30: nye og let øvede", "Fredag 18:00 til
  // 18:45 våbentræning"
  const afterSchedule =
    time &&
    !beforeTime.replace(danishWeekDayREG, "").replace(/\bkl\.?|[\s:,&-]/gi, "");
  // …and who it's for is the class: "Lørdag 09.30-10.00 for Kids"
  if (afterSchedule) rest = capitalise(rest.replace(/^for\s+(?=\p{Lu})/u, ""));
  // A team given only by its ages, in brackets beside the days or the time,
  // is named by them: "Mandag og Onsdag (7-12 år) 17:30 - 18:30". On a line
  // of its own they are a part of the team named above: "(6-10år):"
  const agesOnly = /^\(([^()]+)\)$/.exec(rest)?.[1];
  if (time && agesOnly && givesAges(agesOnly)) rest = agesOnly;
  // The verb before the time isn't the name's: "Minikarate er fra kl. 17,00
  // til kl 18,00"
  rest = rest.replace(/\s+(?:er|foregår)$/i, "");
  const heading = isGenericHeading(rest);
  // A line without a time can give its class's age: "Alder: Fra 13 år". A
  // sentence to the reader doesn't: "Vi har stadig plads til nye unge over
  // 15 år og voksne, der har lyst til at gå til karate."
  const age =
    time || /^(?:vi|du|man|hvis|når)\s/i.test(item)
      ? undefined
      : getAgeAndRankFromClassName(item).ageRange;

  return {
    team,
    // …but not a note's without a time: "Stævnetræning (fredag & søndag)"
    weekdays:
      getRRuleWeekdaysByFullDanishName(
        line.replace(/\([^()]*\)/g, (note) =>
          timeRangeRE.test(note) ? note : "",
        ),
      ) ?? undefined,
    timeRange: time?.timeRange,
    // Which weeks, for the classes on those days: "Fredage i ulige uger"
    weeks: /\b(u?lige)\s+uger\b/i.exec(item)?.[1].toLowerCase(),
    instructors,
    heading,
    trainsWith,
    name:
      !heading && rest && !notNames.some((test) => test(rest, line, !!time))
        ? // A table cell's name is the whole cell: "børnehold (fra 7 år)"
          capitalise(rest)
        : undefined,
    introduces: item.endsWith(":"),
    age: age && isBounded(age) ? age : undefined,
    labeledAge: /^alder\b/i.test(item),
    // The grades of the class above, labelled: "Grad: Begyndere - 4. kyu",
    // "Bælte: Hvid med 2 snip til gul", or as a sentence of their own, ending in a full stop, unlike a team's
    // name: "Teknisk Udvalgstræning" > "Sortbælter (3. dan +)."
    grades:
      /^(?:grad(?:er)?|bælter?):\s*(.+)$/i.exec(item)?.[1] ??
      (!time &&
      /\.$/.test(item) &&
      /\d\.?\s*(?:kyu|dan)\b/i.test(item) &&
      item.split(/\s+/).length <= 5
        ? item
        : undefined),
    // The name came after the time and a full stop, giving the level of the
    // team named above: "Kl. 16.00 – 16.45. Begynder (Dojo 2)"
    levelAfterTime: (!!afterStop && !trailing) || !!afterComma,
    level,
    levelOf,
  };
}

// Between schedules on one line: "Mandag 18-19, onsdag 17-18", "Mandag
// 18.45—20.30 Onsdag 18.00—20.00", "mandage 17:00 - 18:00 og torsdag 17.00
// - 17.50", "Tirsdag 17:15-17:45 & Lørdag 09:30-10:00", "Mandag kl. 17.30 – 18.30 + Sortbæltetræning Torsdag kl. 17.30 –
// 18.30", "man. 17.30-18.30 samt ons. 18.30-19.30". Only after a time, not
// in a list of days: "mandag, tirsdag og fredag 16.15-16.45 Mandag og onsdag
// 16.45-17.30"
const scheduleSeparatorRE = new RegExp(
  `(?<=\\d)\\s+\\+\\s+(?=[^+]*${danishWeekDayRE.source})|(?<=\\d\\.?)\\s*[,;/]\\s*(?=${danishWeekDayRE.source})|(?<=\\d,\\s*\\p{Ll}+)\\s+(?=${danishWeekDayRE.source})|(?<=\\d)\\s+(?:(?:og|samt|&)\\s+)?(?=${danishWeekDayRE.source})`,
  "iu",
);

// A line's schedules, one per weekday and time: "Mandag 17:00 - 18:30,
// onsdag 17:00 - 18:00". A name before the first weekday goes on each:
// "Unge 8-12 år: Tirsdag kl 17-18, Torsdag kl 18-19"
const splitSchedules = (line: string): string[] => {
  const parts = line.split(scheduleSeparatorRE);
  if (parts.length > 1 && parts.every((part) => timeRangeRE.test(part))) {
    const name = parts[0].slice(0, parts[0].search(danishWeekDayRE));
    return [parts[0], ...parts.slice(1).map((part) => name + part)];
  }
  return splitTeams(line);
};

// Several teams' times after one set of days, a schedule each, their names
// before their times: "Børn fra 17.15 -18.15 og farvede bælter … kl. 18.15
// -19.15, sortbælte træning 19.15 – 20.15", or after: "Mandag og onsdag:
// 17-18 Junior, 18-19.30 Voksne". The days go on each. Not times in
// brackets, which are a note's: "Træning 20-21 (opvarmning fra 19.45-20.00)"
function splitTeams(line: string): string[] {
  // Times of day a class can start at, not belt stripes: "Hvid m. snip 1-4"
  const times = timeRangesIn(line).filter(
    (m) =>
      !/\([^)]*$/.test(line.slice(0, m.index)) &&
      Number(m[1]) >= 5 &&
      Number(m[3]) <= 24,
  );
  // Nor a paragraph, a day's event or a sentence after the time, which
  // readLine leaves out whole: "Mandag 16:30–17:30 Optagelse foregår onsdage
  // 17.15 - 18.00"
  if (
    times.length < 2 ||
    isProse(line) ||
    datedDayRE.test(line) ||
    datedWeekdayRE.test(line) ||
    /\b(?:foregår|er|kan|skal|bliver|holdes)\b/i.test(
      line.slice(times[0].index + times[0][0].length),
    )
  ) {
    return [line];
  }
  const days = leadingDaysRE.exec(line)?.[0] ?? "";
  const prefix = danishWeekDayRE.test(days) ? days : "";
  // Names after the times when the first comes first and something other
  // than a joint follows it: "17-18 Junior, 18-19.30 Voksne", but not
  // "19:00-20:30 og herefter cardio/styrke og kamp kl 20.30-21:00"
  const namesAfter =
    /^\s*(?:kl\.?\s*)?$/i.test(line.slice(days.length, times[0].index)) &&
    !/^\s*(?:[,;&+]|(?:og|samt)\b)/i.test(
      line.slice(times[0].index + times[0][0].length),
    );
  const cuts = namesAfter
    ? times.slice(1).map((m) => m.index)
    : times.slice(0, -1).map((m) => m.index + m[0].length);
  // What joins one team's schedule to the next: ", ", " og ", " og kl."
  const joint = /(?:[\s,;&+]|\b(?:og|samt|kl)\b\.?)*$/i;
  return [0, ...cuts].map((at, i) => {
    const piece = line.slice(at, cuts[i] ?? line.length).replace(joint, "");
    if (i === 0) return piece;
    return (
      prefix +
      capitalise(
        piece.replace(
          /^[\s,;&+]*(?:(?:og|samt)\s+)?(?:(?:herefter|derefter|bagefter)\s+)?/i,
          "",
        ),
      )
    );
  });
}

const weekdayCellRE = new RegExp(`^${danishWeekDayRE.source}$`, "i");
const isAll = (
  item: TextTree | undefined,
  re: RegExp,
): item is [string, ...string[]] =>
  Array.isArray(item) && item.every((s) => typeof s === "string" && re.test(s));

// A node's items, one schedule a line
// A weekday ending a group of blocks names nothing in it, but heads the
// blocks after: [["Mandag", [["Karate Fitness", …], "Tirsdag"]], [["ABERNE",
// …], …]]. Not in a column of them: ["Tirsdag", "Torsdag"]
function hoistWeekdays(node: TextTree[]): TextTree[] {
  return node.flatMap((item) => {
    if (!Array.isArray(item)) return [item];
    const children = hoistWeekdays(item);
    const last = children.at(-1);
    return typeof last === "string" &&
      weekdayCellRE.test(last) &&
      Array.isArray(children.at(-2))
      ? [children.slice(0, -1) as TextTree, last]
      : [children as TextTree];
  });
}

function normalize(node: TextTree[]): TextTree[] {
  const items: TextTree[] = [];
  // A table's header: ["Tid", "Hold", "Dojo", "Instruktør"]
  let header: string[] = [];
  for (let i = 0; i < node.length; i++) {
    let item = node[i];
    const [next, previous] = [node[i + 1], items.at(-1)];
    // A card's row: a label and what it says, ["Tid", "17:00 - 17:30"],
    // ["Instruktør", "Klaus Sørensen", "Pia Koustrup"]
    if (
      Array.isArray(item) &&
      item.length > 1 &&
      item.every((cell) => typeof cell === "string") &&
      rowLabelRE.test(String(item[0])) &&
      // …not a table's header: ["Tid", "Hold", "Dojo", "Instruktør"]
      !item
        .slice(1)
        .some((cell) =>
          /^(?:tid|hold|dojo|sal|sted|grad|niveau|alder|instruktør(?:er)?|trænere?)$/i.test(
            String(cell),
          ),
        )
    ) {
      item = `${item[0]}: ${item.slice(1).join(", ")}`;
    }
    if (Array.isArray(item)) {
      if (item.some((cell) => instructorsHeadingRE.test(String(cell)))) {
        header = item.map(String);
      } else if (header.length && item.length > 2) {
        // Its rows: the room isn't the class, and the instructors are
        // labelled, also in the last column when a cell before is blank
        const instructorsAt = header.findIndex((cell) =>
          instructorsHeadingRE.test(cell),
        );
        const roomAt = header.findIndex((cell) =>
          /^(?:dojo|sal|sted|lokale)$/i.test(cell),
        );
        const aligned = item.length === header.length;
        const at = aligned
          ? instructorsAt
          : instructorsAt === header.length - 1
            ? item.length - 1
            : -1;
        // A cell of several lines gives each name beside its role, which
        // isn't a name: "Kresten Hillgaard", "Chefinstruktør (3.dan)"
        const names = (cell: TextTree) =>
          [cell]
            .flat(Infinity as 1)
            .map(String)
            .filter(
              (line) =>
                !/^(?:chef|hjælpe|assistent)?(?:instruktør|træner)\b/i.test(
                  line,
                ),
            )
            .join(", ");
        item = item
          .map((cell, j) =>
            j === at && names(cell) ? `Instruktør: ${names(cell)}` : cell,
          )
          .filter((_, j) => !aligned || j !== roomAt) as TextTree;
      }
    }
    if (typeof item === "string") {
      // An age under its label: "Alder:" > "7-10 år"
      if (
        /^alder:$/i.test(item) &&
        typeof next === "string" &&
        /\d\s*år/i.test(next)
      ) {
        items.push(`${item} ${node[++i]}`);
      } else if (
        // …and a sentence broken by a link, which runs on into it:
        // "Konditionstræning er inkluderet i kontingentet, hvis man går til
        // karate hos" > "Sydkystens Karate Klub". Not a team's name, nor its
        // times: "I nogle perioder kan der være træning på" > "Mandage", nor
        // a note: "Kata træning (kom 15 min før til" > "selv opvarmning)"
        /\s(?:på|ved|hos|til|med|i)$/.test(item) &&
        !/\([^)]*$/.test(item) &&
        item.split(/\s+/).length >= 6 &&
        typeof next === "string" &&
        !/\d/.test(next) &&
        !danishWeekDayRE.test(next)
      ) {
        items.push(`${item} ${node[++i]}`.replace(/[^.!?:]$/, "$&."));
      } else if (placeLabelRE.test(item) && typeof next === "string") {
        // …and a place under its: "Dojo.:" > "- Vesterhavshallen, Ringkøbing"
        items.push(`${item} ${node[++i]}`);
      } else if (
        // …and instructors listed under theirs: "Instruktører:" > ["Sempai
        // Lone", "Sempai Steen", "Sempai Esben"]
        /:$/.test(item) &&
        listedInstructorsRE.test(`${item} x`) &&
        Array.isArray(next) &&
        next.every(
          (name) =>
            typeof name === "string" &&
            !/[:\d]/.test(name) &&
            !danishWeekDayRE.test(name),
        )
      ) {
        items.push(`${item} ${next.join(", ")}`);
        i++;
      } else if (
        // …or on the line under it: "Involverede trænere:" > "Brian Jensen og
        // Carsten Alberg"
        /:$/.test(item) &&
        listedInstructorsRE.test(`${item} x`) &&
        typeof next === "string" &&
        !/\d/.test(next) &&
        parseInstructors(`${item} ${next}`)
      ) {
        items.push(`${item} ${node[++i]}`);
      } else if (
        // …and with their grades, maybe over the rest of the block:
        // "Instruktører" > ["Ole Nielsen, 7.Dan Karate", "Jens Christensen.
        // Karate"], "Niels Heitmann, 1.Dan Jiu-Jitsu"
        instructorsHeadingRE.test(item.replace(/[.:]+$/, "")) &&
        next !== undefined &&
        listedNames(next)
      ) {
        const names: string[] = [];
        for (
          let found;
          (found = node[i + 1] && listedNames(node[i + 1]));
          i++
        ) {
          names.push(...found);
        }
        items.push(`${item.replace(/[.:]*$/, ":")} ${names.join(", ")}`);
      } else {
        items.push(...splitSchedules(withDashedRanges(item)));
      }
    } else if (
      isAll(item, danishWeekDayRE) &&
      isAll(next, timeRangeRE) &&
      item.length === next.length
    ) {
      // Table columns: ["Tirsdag", "Torsdag"], ["17:00-18:30", "18:30-20:00"]
      items.push(...item.map((day, j) => [day, next[j]] as TextTree));
      i++;
    } else if (
      typeof item[0] === "string" &&
      timeRangeRE.test(item[0]) &&
      !item.some((s) => typeof s === "string" && danishWeekDayRE.test(s)) &&
      Array.isArray(previous) &&
      typeof previous[0] === "string" &&
      weekdayCellRE.test(previous[0])
    ) {
      // A table row leaving its weekday blank has the one above's:
      // ["Onsdag", "16:15-16:45", …], ["17:00-18:00", "børnehold (fra 7 år)"]
      items.push([previous[0], ...item] as TextTree);
    } else {
      items.push(item);
    }
  }
  return items;
}

// A description of a team in sentences, ending in a full stop: "Ren kumite.
// Her træner du afstand, timing og taktik, …"
const isDescription = (text: string) =>
  /[^.]\.$/.test(text) && text.split(/\s+/).length >= 6;

// A team's level, on a line of its own: "Begynder", "Let øvede", "Øvet"
const isLevel = (name: string) =>
  /^(?:(?:ny)?begyndere?|(?:let[\s-]?)?øve(?:de|t)|mellem|avancerede?)$/i.test(
    name,
  );

// Details a node gives for the classes beside it, not just inside it,
// like a team named in a block of its own: [["Børneholdet", […]],
// ["Tirsdag 17:45 till 19:00"]]
interface Beside {
  ageRange?: Range;
  instructors?: string[];
  className?: string;
  // A name the node left unused, for times right after it: [["brun-sort",
  // "(fra 8/10 år)"], "mandag+onsdag 19:30-21:00"]
  unusedName?: string;
  // …and the ages it gave with it: [["Børnehold", "4 - 10år", "Begynder"],
  // "Lørdag: 10:30 - 11:30"]
  unusedAge?: Range;
  // Whether it only describes, naming nothing and giving no times: a team's
  // description and belts between its name and its times
  describesOnly?: boolean;
  // Whether its classes were only levels of the team it left unused, whose
  // own times come after it: ["Fra 8 år", "Børnehold", "Begyndere onsdag
  // 18.00—19.00"], "Onsdag 18.00—20.00"
  levelsOnly?: boolean;
}

// A team's name, by its ages or the people it's for: "Børn (6–14 år)",
// "Voksne"
const isTeamName = (name: string | undefined, options: ParseClassesOptions) =>
  !!name &&
  (givesAges(name, options) ||
    /^(?:børn|voksne?|junior|senior|unge|mini|kids)/i.test(name));

// A line that's only an age, which a team's name may come after: "Fra 8
// år" > "Børnehold"
const isOnlyAge = (name: string | undefined): name is string =>
  !!name &&
  /^(?:fra|over|under)?\s*\+?\d{1,2}\s*(?:(?:[-–]|til)\s*\d{1,2}\s*)?\+?\s*(?:år|årige)(?:\s+og\s+op(?:efter|ad)?)?\.?$/i.test(
    name,
  );

// A line that only names a class, with no time or weekday of its own
const isPlainName = (item: TextTree | undefined, now: Date) => {
  if (typeof item !== "string") return false;
  const next = readLine(item, now);
  return !!next.name && !next.timeRange && !next.weekdays;
};

// A team's fees, sign-up link, room or a label left empty, given after its
// times: "Kontingent pr. sæson (Januar-Juni 2027): 900,- kr.", "Klik her for
// tilmelding prøvetime og indmeldelse", "Dojo 2", "Hjælpetrænere:"
const isTeamDetail = (line: string) =>
  feeRE.test(line) ||
  /^klik her\b|^(?:(?:ansvarlige?|involverede)\s+|chef|hjælpe)?trænere?:$|^(?:dojo|sal|lokale)\b:?[\s\d+]*$/i.test(
    line,
  );

// A heading that labels a team's times rather than starting a section: "Tid
// og sted", "Praktisk information", "Træningstider:"
const timesLabelRE =
  /^(?:(?:tid(?:spunkt)?(?: og sted)?|tider og instruktører|praktisk(?:e)? (?:information|info|oplysninger)):?|træningstider:)$/i;

const keyName = (name: string) => name.toLowerCase().replace(/\s+/g, "");

const length = (parsed: ParsedClass) =>
  parsed.nextEnd.getTime() - parsed.nextStart.getTime();

const union = (ranges: Range[]) => ({
  min: ranges.some((r) => r.min === null)
    ? null
    : Math.min(...ranges.map((r) => r.min!)),
  max: ranges.some((r) => r.max === null)
    ? null
    : Math.max(...ranges.map((r) => r.max!)),
});

// What a class trains for, by its name: kata, fighting, or competitions, of
// either: "Konkurrencehold", "Stævnetræning", "Elite & Talent"
const classType = (className: string): ParsedClass["type"] =>
  /kata/i.test(className)
    ? "kata"
    : /kamp|kumite|fight class/i.test(className)
      ? "kamp"
      : /konkurrence|stævne|elite|talent|landshold/i.test(className)
        ? "stævne"
        : null;

// Grades that say nothing: every one, from white belt up
const anyGrade = (range: Range) => range.min === -10.5 && range.max === null;

// A weekly class at its next times, with the ages and grades its name gives,
// or else those given: a Klubmodul card's ages for its "Børn", the grades in
// its description
function weeklyClass(
  className: string,
  weekday: Weekday | WeekdayStr,
  times: { nextStart: Date; nextEnd: Date },
  options: ParseClassesOptions,
  given: { ageRange?: Range; rankRange?: Range; instructors?: string[] } = {},
): ParsedClass {
  const named = getAgeAndRankFromClassName(className, options);
  const ageRange = isBounded(named.ageRange)
    ? named.ageRange
    : (given.ageRange ?? named.ageRange);
  const rankRange = anyGrade(named.rankRange)
    ? (given.rankRange ?? named.rankRange)
    : named.rankRange;
  return {
    className,
    weekday: weekday.toString() as WeekdayStr,
    ...times,
    ageRange,
    type: classType(className),
    // Children of any grade have no lower bound on their grades, also with
    // the ages given beside the name, as with them in it: "Nye Mini Budo" >
    // "5-7 år"
    rankRange:
      !isBounded(named.ageRange) &&
      ageRange.max !== null &&
      ageRange.max < 13 &&
      rankRange.min === -10.5
        ? { ...rankRange, min: null }
        : rankRange,
    ...(given.instructors?.length && { instructors: given.instructors }),
  };
}

// The club's age groups and the weeks a class is in, for a parse's classes
const finish = (classes: ParsedClass[], options: ParseClassesOptions) =>
  classes.map(withAgeGroups(options)).map(inItsWeeks).map(onItsDay);

// Whether a block gives weekdays or times
const hasTimes = (block: TextTree): boolean =>
  typeof block === "string"
    ? timeRangeRE.test(block) || danishWeekDayRE.test(block)
    : block.some(hasTimes);
// A card's labelled rows, one of them its times: [["Alder", "6 – 14 årige"],
// ["Dage & tider", "Man+ons 17-18, lør 10-11"], …]
const isTimedCard = (block: TextTree): boolean =>
  typeof block !== "string" &&
  block.every(
    (row) =>
      typeof row !== "string" &&
      typeof row[0] === "string" &&
      row.every((cell) => typeof cell === "string"),
  ) &&
  block.some(
    (row) =>
      typeof row !== "string" &&
      rowLabelRE.test(String(row[0])) &&
      hasTimes(row),
  );
// Whether a block starts with its times, maybe after notes: [["Gratis ekstra
// træning for medlemmer", "Fredag Kl. 16:30 - 17:30"]], or is a timed card
const opensWithTimes = (block: TextTree): boolean =>
  typeof block === "string"
    ? hasTimes(block)
    : isTimedCard(block) ||
      (block.length > 0 &&
        (typeof block[0] !== "string"
          ? hasTimes(block[0]) || isTimedCard(block[0])
          : // A group of lines, its times after any notes
            block.every((item) => typeof item === "string")
            ? hasTimes(block)
            : opensWithTimes(block[0])));

// A scope of a schedule's lines: what a block passes down to the blocks inside
// it and on to its later lines
interface Scope {
  // The team the times are for
  name?: string;
  // Whether times have used the name yet
  used?: boolean;
  // The name the block above gave itself and no times used, which names in
  // this block add to: "Kidzz" > ["3-5 år", "Torsdag 16:30-17:30"]
  parent?: string;
  // The weekdays in effect when it was given, as a weekday after it stops it
  // naming: "Træningstider" > "Tirsdag" > "Børn"
  parentWeekdays?: Weekday[];
  // The unused name of the block before, for times naming nothing
  blockName?: string;
  // A time that named no class, for the names after it, also in the blocks
  // after it: "18:00 – 19:00:" > "Mon hold", "17.00 - 18.30" >
  // ["Hvidbæltehold", "Mixhold"]
  pending?: { weekdays: Weekday[]; range: TimeRange };
  // Inside a card, whose time is labelled: "Tid: 17:30 - 18:45"
  card?: boolean;
  // Inside a record: a block beside at least one other that gives times, like
  // a booking page's team or a table's row
  record?: boolean;
  weekdays?: Weekday[];
  // The weeks those weekdays are in, if not all: "lige", "ulige"
  weeks?: string;
  ageRange?: Range;
  instructors?: string[];
  // Where the classes train: "Dojo.:" > "- Kraftværket, Videbæk"
  location?: string;
}

// How a page's schedule puts its lines together, read from all of them at
// once before any class is made: whether a time that names nothing takes the
// name after it, ["18:00 – 19:00:", "Mon hold"], rather than the name above
// it, ["Børnehold", "Mandag 17-18", "Onsdag 17-18"]
interface Layout {
  nameAfter: boolean;
}
interface LayoutLine {
  kind: "time" | "named time" | "name" | "heading" | "other";
  text: string;
  // The record the line is in, if any: a block beside at least one other
  // that gives times, like a card or a table's row
  record: number;
}
function readLayout(tree: TextTree[], now: Date): Layout {
  const lines: LayoutLine[] = [];
  let records = 0;
  const read = (node: TextTree[], record: number) => {
    const items = normalize(node);
    const timed = items.filter(
      (item) => Array.isArray(item) && hasTimeRange(item),
    );
    for (const item of items) {
      if (Array.isArray(item)) {
        read(
          item,
          timed.length > 1 && timed.includes(item) ? ++records : record,
        );
        continue;
      }
      const line = readLine(item, now);
      if (line.ignored) continue;
      const kind = line.timeRange
        ? line.name || line.level
          ? "named time"
          : "time"
        : line.heading
          ? "heading"
          : line.name && !line.weekdays && !line.onlyInstructors
            ? "name"
            : "other";
      lines.push({ kind, text: item, record });
    }
  };
  read(hoistWeekdays(tree), 0);

  const times = lines
    .map((line, index) => (line.kind === "time" ? index : -1))
    .filter((index) => index >= 0);
  const nameBetween = (from: number, to: number) =>
    lines.slice(from + 1, to).some((line) => line.kind === "name");

  // A header row says the order outright: "Tid", "Hold", "Assistenter"
  const column = (text: string) =>
    /^(?:tid|tidspunkt|kl\.?|klokken)$/i.test(text)
      ? "time"
      : /^(?:hold|holdnavn|navn)$/i.test(text)
        ? "name"
        : undefined;
  const header = lines.findIndex(
    (line, index) =>
      column(line.text) &&
      column(lines[index + 1]?.text ?? "") &&
      column(line.text) !== column(lines[index + 1].text),
  );
  // Otherwise each record says it by where its first name is, before or
  // after its first time, or right above the record: "Shōrin-Ryū Kids 8+" >
  // ["Mandag og Torsdag.", "Kl. 15:45-16:45", "Børnehold"]
  let recordsBefore = 0;
  let recordsAfter = 0;
  const counted = new Set<number>();
  for (const index of times) {
    const { record } = lines[index];
    if (!record || counted.has(record)) continue;
    counted.add(record);
    const first = lines.findIndex((line) => line.record === record);
    const name = lines.findIndex(
      (line) => line.record === record && line.kind === "name",
    );
    const above = lines[first - 1];
    if (
      (name >= 0 && name < index) ||
      (above?.kind === "name" && !above.record)
    )
      recordsBefore++;
    else if (name > index) recordsAfter++;
  }
  // …and without records, each stretch between headings by which way names
  // more of its times
  let before = 0;
  let after = 0;
  const headings = [
    -1,
    ...lines
      .map((line, index) => (line.kind === "heading" ? index : -1))
      .filter((index) => index >= 0),
    lines.length,
  ];
  for (let h = 0; h + 1 < headings.length; h++) {
    const stretch = times.filter(
      (index) => index > headings[h] && index < headings[h + 1],
    );
    for (const [k, index] of stretch.entries()) {
      const above = nameBetween(headings[h], index);
      const below = nameBetween(index, stretch[k + 1] ?? headings[h + 1]);
      if (above) before += below ? 1 : 2;
      if (below) after += above ? 1 : 2;
    }
  }
  const byRecords =
    recordsBefore + recordsAfter >= 2 &&
    Math.max(recordsBefore, recordsAfter) >=
      2 * Math.min(recordsBefore, recordsAfter);
  const nameAfter =
    header >= 0
      ? column(lines[header].text) === "time"
      : byRecords
        ? recordsAfter > recordsBefore
        : after > before;

  return { nameAfter };
}
const hasTimeRange = (block: TextTree): boolean =>
  typeof block === "string"
    ? timeRangeRE.test(block)
    : block.some(hasTimeRange);

// Classes from a page's text tree. Each line says what it is on its own
// (readLine): a heading, a team's name, weekdays, ages, instructors, or a
// time with maybe its weekdays and name. A block's lines are read in order
// in a scope of their own, which takes the name, weekdays, ages and
// instructors of the scope above:
//
//   block := (line | block)*
//   line  := HEADING            no name applies after it
//          | NAME               names the times after it, or the time before
//          | WEEKDAYS           the days of the times after them
//          | AGE                the ages of the classes after it
//          | INSTRUCTORS        the classes just made, or those after it
//          | [WEEKDAYS] TIME [NAME]   a class on each weekday
export function parseClassesSchedulesTree(
  tree: TextTree[],
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const classes: ParsedClass[] = [];
  const layout = readLayout(tree, now);
  // A key describing teams the schedule names: "Børn 4 - 11-15år",
  // "Voksen/unge 1 - Nye-5kyu"
  const teamKey = new Map<string, { name: string; description: string }>();
  // Teams that train with another for now
  const sharing: { team: string; partner: string; weekdays?: Weekday[] }[] = [];

  // Classes on each weekday at a time, named and with what the scope gives.
  // The weeks a weekday gave go in the name, as a note: "Fredage i ulige
  // uger" > "Alle kan deltage fra 17:00 - 18:30" -> "Alle kan deltage (ulige
  // uger)"
  const make = (
    name: string,
    { weekdays, range }: { weekdays: Weekday[]; range: TimeRange },
    scope: Scope,
    instructors = scope.instructors,
  ) => {
    const weeksNote =
      scope.weeks && !/\buger\b/i.test(name) ? ` (${scope.weeks} uger)` : "";
    const made = weekdays.map((weekday) =>
      weeklyClass(
        qualify(options.team, name) + weeksNote,
        weekday,
        getNextStartAndEnd(range, weekday, now),
        options,
        { ageRange: scope.ageRange, instructors },
      ),
    );
    if (scope.location) {
      for (const parsed of made) parsed.location = scope.location;
    }
    classes.push(...made);
    return made;
  };

  // A name added to the one above it, unless one says the other already:
  // "Voksenhold" > "Voksen træner" is "Voksenhold", "Børnehold" > "BØRN 3" is
  // "BØRN 3"
  const qualify = (above: string | undefined, name: string) =>
    !above
      ? name
      : keyName(above).startsWith(keyName(name))
        ? above
        : keyName(name).startsWith(
              keyName(above).replace(/(?:e|s)?hold(?:et)?$/, ""),
            )
          ? name
          : `${above}, ${name}`;

  // A block's lines, in a scope of its own. It returns what it gives the
  // lines beside it: a name it left unused, which names the block after it,
  // and labelled ages and instructors: [["Alder: 6-15 år", "Underviser:
  // Senpai Jesper"], ["MANDAG", "…"]]
  function walk(node: TextTree[], inherited: Scope): Beside {
    const scope: Scope = { ...inherited };
    const beside: Beside = {};
    const start = classes.length;
    // The classes the line before made, for instructors and details after
    let justMade: ParsedClass[] = [];
    // The classes above a list of instructors under their own heading, which
    // it is for: "Trænere" > "- Sempai Dan Faurskov Poulsen - Børnehold"
    let listing: ParsedClass[] | undefined;
    // The last line of instructors, which the next adds to: "Ansvarlig
    // træner: Michelle Holmkjær", "Hjælpetrænere: Van Skov-Hansen"
    let instructorsAt = -1;
    // A name this block gave that no times used
    let unused: string | undefined;
    // The ages in effect when it did, before those given for it
    let agesAtName: Range | undefined;
    // Whether this block has named a team itself
    let namedHere = false;
    // The weekdays in effect when it did
    let nameWeekdays: Weekday[] | undefined;
    // A team introducing its times, which names the times after it that
    // name themselves: "Børnehold (lille sal i stueetagen):" > "Mandag: 17:30
    // – 19:00 Fællestræning begge hold"
    let introducing: string | undefined;
    // The unused name of the block just before
    let blockName: string | undefined;
    // …and the ages that block gave with it
    let blockAge: Range | undefined;
    // The name of the line before, which gave its own time, for times after
    // it that name nothing: "Kata: onsdag 18.00-19.00" > "Fredag 18.00-20.00"
    let timedName: string | undefined;
    // …and the ages its block gave it, for the rest of its line
    let timedAge: Range | undefined;
    // The classes a card's name made with the card's time, which the names
    // after it describe: ["Karate Tweens II", "Børn (11 – 15 år.)"]
    let described: ParsedClass[] = [];
    // Whether the block has given prose or ages, naming nothing: "For børn 7
    // – 9 år opdelt i 2 hold:", "Karatetræningen bliver på dette hold mere
    // intens …"
    let prose = false;
    // How many of its classes are levels of its team, under its name
    let levelClasses = 0;
    // Whether its lines only describe a team, in sentences or by its grades
    let describing = true;
    // How many of its lines are bulleted names
    let bulletNames = 0;
    // The team a line gave its level: "Juniorer træner Onsdag kl.
    // 17.30-19.00 (begynder)"
    let levelTeam: string | undefined;

    const items = normalize(node);
    const card = items.some(
      (item) => typeof item === "string" && /^tid(?:spunkt)?:\s/i.test(item),
    );
    const wrapper = items.every((item) => Array.isArray(item));
    const timed = items.filter(
      (item) => Array.isArray(item) && hasTimeRange(item),
    );
    for (const [index, entry] of items.entries()) {
      const previous = justMade;
      justMade = [];
      if (Array.isArray(entry)) {
        const before = classes.length;
        // A block's unused name names the next block, if that starts with its
        // times: [["Minikarate", ["Børn 6-8 år"]], [["Tirsdag", "Kl. 17:30 -
        // 18:30"], …]]
        // …and on into that block's first, where its times are
        const named = opensWithTimes(entry)
          ? (blockName ?? (index === 0 ? inherited.blockName : undefined))
          : undefined;
        const ownName =
          !scope.used && unused !== undefined ? scope.name : undefined;
        const given = walk(entry, {
          ...scope,
          blockName: named,
          // …with the ages it gave: [["Juniorhold", "10 - 14 år"],
          // ["Tirsdag: 18:00 - 19:00", "Torsdag: 18:00 - 19:00"]]
          ...(named !== undefined &&
            named === blockName &&
            blockAge && {
              ageRange: blockAge,
            }),
          card,
          // …and the one timed block inside a record is the record too:
          // [["Pandaerne | 1", "Kl. 17:00 - 18:00", "6 - 13 år"], "Tilmeld"]
          record:
            timed.includes(entry) && (timed.length > 1 || !!inherited.record),
          // …and through a block of prose or ages that names nothing:
          // "Karate Kids (7 - 9 år)" > "For børn 7 – 9 år opdelt i 2 hold:" >
          // "Begyndere (hvid til rød/hvid)", or of blocks only, to each of
          // them: "Begynderhold" > [["Miniput", …], ["Børn & unge", …]]
          parent:
            ownName ??
            (wrapper && !inherited.used
              ? inherited.parent
              : !scope.used && !namedHere && prose
                ? inherited.parent
                : undefined),
          parentWeekdays: ownName ? nameWeekdays : inherited.parentWeekdays,
        });
        if (classes.length > before) {
          justMade = classes.slice(before);
          scope.used = true;
          unused = undefined;
          blockName = given.levelsOnly ? given.unusedName : undefined;
          blockAge = given.levelsOnly ? given.unusedAge : undefined;
          continue;
        }
        // A block describing the team named before it leaves it the name:
        // [["Nye Mini Budo", "5-7 år"], ["For børn, der er helt nye til
        // karate. …", "Bælte: Hvid og hvid med 1 snip"], "Mandag-fredag
        // 16.15-16.45"]
        if (!given.describesOnly) {
          blockName = given.unusedName;
          blockAge = given.unusedAge;
          describing = false;
        }
        // Instructors right after a class are its own: ["18.30 - 19.45 |
        // Voksen, 1.-2. dan", ["Dojo 2", "Instruktører: Sensei Casper"]]
        if (given.instructors && previous.length && !hasTimes(entry)) {
          for (const parsed of previous) parsed.instructors = given.instructors;
        } else if (given.instructors) scope.instructors = given.instructors;
        if (given.ageRange) scope.ageRange = given.ageRange;
        // A team's name in a block of its own names the times after it:
        // [["Børneholdet", […]], ["Tirsdag 17:45 till 19:00"]]
        if (given.className) {
          scope.name = given.className;
          scope.used = false;
        }
        continue;
      }

      const line = readLine(entry, now);
      if (!line.grades && !isDescription(entry)) describing = false;
      // A line saying nothing about classes, a price or a season, doesn't
      // part a class from its instructors: "Tirsdage kl.17.00-17.40" > "kr.
      // 450,-" > "Uge 34 til 1 juni" > "Instruktør: Kresten Hillgaard"
      if (Object.values(line).every((value) => !value)) justMade = previous;
      if (line.team) teamKey.set(keyName(line.team.name), line.team);
      // The unnamed times right after a block take its unused name
      const fromBlock =
        line.timeRange && !line.name && !line.level ? blockName : undefined;
      const fromBlockAge = fromBlock ? blockAge : undefined;
      // …past a line giving only the team's ages, or who it's for: "For Kids
      // som har trænet før, og allerede indmeldt.", its grades: "Bælte: Hvid
      // og hvid med 1 snip", or a description in sentences: "Ren kumite. Her
      // træner du afstand, timing og taktik, …"
      if (
        line.name ||
        line.timeRange ||
        line.weekdays ||
        !(
          line.age ||
          line.grades ||
          /^for\s/i.test(entry) ||
          isDescription(entry)
        )
      ) {
        blockName = blockAge = undefined;
      }
      // …though ages given after the block are the team's, not the block's:
      // ["Kids/Børn 1", "…også i 0 klasse."] > "Aldersgruppen på Kids/Børnehold
      // er fra 5-7 år" > ["Træning:", "Mandag 17.00-17.45"]
      if (line.age) blockAge = undefined;

      // A card's labelled grades are its class's, and its instructors are
      // still to come: ["Grad", "2. dan - 5. dan"], ["Instruktør", …], also
      // past its fees and room: "Dojo 2" > "Instruktører: Sensei Casper"
      if (previous.length && (line.grades || isTeamDetail(entry))) {
        const grades =
          line.grades &&
          getAgeAndRankFromClassName(line.grades, options).rankRange;
        if (grades && isBounded(grades)) {
          for (const parsed of previous) parsed.rankRange = grades;
        }
        justMade = previous;
        continue;
      }
      // Instructors after a class are its own, before one they're for what
      // follows
      // A place is the classes' after it, or the ones just before it
      if (line.place) {
        if (previous.length && previous.every((parsed) => !parsed.location)) {
          for (const parsed of previous) parsed.location = line.place;
          justMade = previous;
        } else scope.location = line.place;
        continue;
      }
      if (line.onlyInstructors && listing) {
        const { onlyInstructors, instructorsTeam } = line;
        for (const parsed of listing) {
          if (
            !instructorsTeam ||
            keyName(parsed.className).startsWith(keyName(instructorsTeam))
          ) {
            parsed.instructors = [
              ...(parsed.instructors ?? []),
              ...onlyInstructors,
            ];
          }
        }
        continue;
      }
      listing = undefined;
      if (line.onlyInstructors) {
        const { onlyInstructors } = line;
        const add = (had?: string[]) =>
          instructorsAt === index - 1 && had
            ? [...had, ...onlyInstructors]
            : onlyInstructors;
        // …or, ending a block of only classes, none of which have their own,
        // all of the block's: "Mandag kl. 17.30 til kl. 18.30: nye og let
        // øvede", …, "Morten Beck er træner"
        const block = classes.slice(start);
        const all =
          previous.length &&
          index === items.length - 1 &&
          items
            .slice(0, index)
            .every(
              (item) => typeof item === "string" && timeRangeRE.test(item),
            ) &&
          block.every((parsed) => !parsed.instructors);
        for (const parsed of all ? block : previous)
          parsed.instructors = add(parsed.instructors);
        if (previous.length) justMade = previous;
        else scope.instructors = beside.instructors = add(scope.instructors);
        instructorsAt = index;
        continue;
      }
      if (line.ignored) continue;
      // A heading starts a section that no name above applies to, unless it
      // labels the times of the team above: "Børn 7 – 9 år" > "Tid og sted",
      // "Børn (6–14 år)" > "Træningstider". Those then only name the times
      // that don't name themselves
      if (line.heading) {
        if (instructorsHeadingRE.test(entry.replace(/[.:]+$/, ""))) {
          listing = classes
            .slice(start)
            .filter((parsed) => !parsed.instructors);
        }
        // …or "Træningstider" plain, under a team's own name: "Børn (6–14
        // år)" > "Træningstider", not a page's "Om holdet"
        const teamTimes =
          /^træningstider$/i.test(entry) &&
          isTeamName(
            namedHere ? unused : scope.name?.split(", ").at(-1),
            options,
          );
        // A label right under a name of this block whose times are still to
        // come keeps it too: "Konditionstræning" > "For alle medlemmer." >
        // "Tid og sted" > "Lørdag kl. 08.30 – 09.30"
        if (
          !teamTimes &&
          !(timesLabelRE.test(entry) && (!namedHere || unused !== undefined))
        ) {
          scope.name = undefined;
        }
        scope.used = true;
        unused = timedName = undefined;
        continue;
      }
      if (line.weekdays) {
        scope.weekdays = line.weekdays;
        // …and their weeks, if not a class's own: "Mandag 17.00-18.00 Kobudo
        // (lige uger)" > "18.00-19.00 Karate" is every week
        scope.weeks = line.name ? undefined : line.weeks;
        // A line's name names the times after it, but not past another day:
        // "Søndag træner vi i Præstøhallen" > "Kl 12:30-14:00,"
        if (!line.timeRange) timedName = undefined;
      }
      // A level names its class when a team above has it, or when nothing
      // else would name the class: "Tirsdag 18.00 - 19.15 (kyu-grader)" on
      // the junior team's page is the junior team's
      const name =
        line.name ??
        (line.level && (scope.name !== undefined || !options.unnamed)
          ? capitalise(line.level)
          : undefined);
      if (name && /^[-–•*]\s/.test(entry)) bulletNames++;
      // A team training with another for now: "Børn (8-17 år) øvede Pt.
      // fællestræning med voksne øvede"
      const team = name ?? scope.name;
      if (line.trainsWith && team) {
        sharing.push({
          team,
          partner: line.trainsWith,
          weekdays: line.weekdays,
        });
      }

      if (!line.timeRange) {
        if (!name && !line.weekdays) prose = true;
        // A card's name after the one that took its time describes that
        // class: ["Karate Tweens II", "Børn (11 – 15 år.)"]
        const describes = !!name && described.length > 0 && !line.introduces;
        // A name line right after an unused name is a subtitle, venue or the
        // like: ["Nybegynder", "Idrætslokale 1", "Mandag kl. 18-19.30"],
        // unless it introduces what follows, "Karate 6–9 år:", or names a
        // team of its own: "Voksne begyndere", though not who a team is for:
        // "Ninja-Karate" > "Børn med særlige behov". Its ages still count:
        // "Børn- og juniorhold er fra 8 - 14 år." > "Voksenhold er fra 15 år
        // og op."
        const subtitle =
          describes ||
          (!!name &&
            unused !== undefined &&
            !line.introduces &&
            !isOnlyAge(unused) &&
            !isLevel(unused) &&
            !/^alle (?:niveauer|grader)$/i.test(unused) &&
            !(
              /^(?:voksne?|børn|junior|senior|unge)\b/i.test(name) &&
              name.replace(/\s*\([^)]*\)/g, "").split(/\s+/).length <= 3
            ));
        // …but a level under the name is the team's: ["Børnehold", "4 -
        // 10år", "Begynder"] is "Børnehold, Begynder"
        if (subtitle && !describes && scope.name && isLevel(name)) {
          scope.name = `${scope.name}, ${name}`;
          unused = `${unused}, ${name}`;
          continue;
        }
        // A description gives its class the ages its name doesn't
        for (const parsed of describes && line.age ? described : []) {
          if (!isBounded(parsed.ageRange)) parsed.ageRange = line.age!;
        }
        // …as do ages after a record's times, past what else the record
        // gives: ["Pandaerne | 1", "Kl. 17:00 - 18:00", "Flere tider",
        // "Karate", "6 - 13 år"]
        if (inherited.record && isOnlyAge(entry) && classes.length > start) {
          for (const parsed of classes.slice(start)) {
            if (!isBounded(parsed.ageRange)) parsed.ageRange = line.age!;
          }
          continue;
        }
        if (name && scope.pending && !describes) {
          justMade = make(name, scope.pending, scope);
          if (inherited.card) described = justMade;
        } else if (name && !subtitle && !options.className) {
          // The age before it is the team's: "Fra 8 år" > "Børnehold"
          if (isOnlyAge(unused)) {
            scope.ageRange = beside.ageRange = getAgeAndRankFromClassName(
              unused,
              options,
            ).ageRange;
          }
          // …and the name above it, until this block's own times have come:
          // "Kidshold" > ["…", "KIDS 1"], "Træning: Tirsdag 17:15-17:45" >
          // "KIDS 2 - FOR HELT NYE KIDS"
          scope.name = qualify(
            classes.length > start
              ? undefined
              : scope.weekdays === inherited.parentWeekdays
                ? inherited.parent
                : undefined,
            name,
          );
          // …and the level before it too, its label: "Øvede" > "Ichiban" is
          // "Ichiban, Øvede", and "Alle niveauer" > "Ung / voksen" just the
          // team
          const levelBefore =
            unused !== undefined && isLevel(unused) ? unused : undefined;
          if (levelBefore) scope.name = `${scope.name}, ${levelBefore}`;
          scope.used = false;
          namedHere = true;
          nameWeekdays = scope.weekdays;
          introducing =
            line.introduces && !line.weekdays ? scope.name : undefined;
          unused = levelBefore ? `${name}, ${levelBefore}` : name;
          agesAtName = scope.ageRange;
        } else if (line.age) {
          // A line of ages applies to its class: "Alder: Fra 13 år"
          scope.ageRange = line.age;
          if (line.labeledAge) beside.ageRange = line.age;
        }
        continue;
      }

      if (!scope.weekdays) continue;
      const at = { weekdays: scope.weekdays, range: line.timeRange };
      // A time before its name takes the name on the next line, in a block
      // not named otherwise: ["18:00 – 19:00:", "Mon hold"]
      if (
        !name &&
        !options.className &&
        layout.nameAfter &&
        isPlainName(items[index + 1], now)
      ) {
        scope.pending = at;
        continue;
      }
      // A level is its team's: "Mini karate 5 – 7 år" > "Kl. 16.00 – 16.45.
      // Begynder (Dojo 2)", in the same block, and in brackets also further
      // up: "Voksen træner" > "Mandag kl. 17.00-18.30 (øvet)"
      // …but not a level its own line gives a team: "Juniorer træner Onsdag
      // kl. 17.30-19.00 (begynder)", whose team has the levels after it:
      // "Mandag kl. 17.00-19.00 (øvet)" is "Juniorer, Øvet"
      const leveled =
        !line.levelOf && (line.level || (line.levelAfterTime && namedHere))
          ? (levelTeam ?? scope.name)
          : undefined;
      // A level with its own times under a team's name, before the team's
      // times: "Børnehold" > "Begyndere onsdag 18.00—19.00" is "Børnehold,
      // Begyndere"
      const teamOfLevel =
        name &&
        !leveled &&
        isLevel(name) &&
        namedHere &&
        !scope.used &&
        unused !== undefined
          ? scope.name
          : undefined;
      const className =
        options.className ??
        (name &&
          (leveled
            ? `${leveled}, ${name}`
            : teamOfLevel
              ? `${teamOfLevel}, ${name}`
              : qualify(introducing, name))) ??
        fromBlock ??
        // The block's own name, given it from before, comes before a team
        // named further up whose times came already: "KIDS 2" > "Træning:
        // Tirsdag 16.30-17:00" > ["Kids/Børn 1", …] > ["Træning:", "Mandag
        // 17.00-17.45"]
        (scope.used && !namedHere ? scope.blockName : undefined) ??
        introducing ??
        (scope.used ? timedName : undefined) ??
        scope.name ??
        scope.blockName ??
        options.unnamed ??
        options.team;
      scope.pending = className ? undefined : at;
      if (!className) continue;
      const blockAgeHere =
        className === fromBlock
          ? fromBlockAge
          : className === timedName
            ? timedAge
            : undefined;
      const made = make(
        className,
        at,
        blockAgeHere ? { ...scope, ageRange: blockAgeHere } : scope,
        line.instructors,
      );
      // A line of several schedules makes one team's classes: "Træning:
      // Tirsdag 17:15-17:45 & Lørdag 09:30-10:00"
      justMade = previous.every((parsed) => parsed.className === className)
        ? [...previous, ...made]
        : made;
      described = [];
      if (line.levelOf) levelTeam = line.levelOf;
      // …as does a block's name, for the rest of its line: ["…", "KIDS 1"] >
      // "Træning: Tirsdag 17:15-17:45 & Lørdag 09:30-10:00"
      timedName =
        (name && !line.level) || (!name && className === fromBlock)
          ? className
          : undefined;
      timedAge = timedName === undefined ? undefined : blockAgeHere;
      // …which leaves the team its name, for its own times
      if (teamOfLevel) {
        timedName = undefined;
        levelClasses += made.length;
        continue;
      }
      scope.used = true;
      unused = undefined;
    }
    // …also with a note after it: "BØRNEHOLDET (Børn 8 – 14 år. Nybegyndere
    // og øvede)"
    if (
      unused !== undefined &&
      /hold(?:et)?(?:\s*\([^()]*\))?$/i.test(scope.name ?? "")
    ) {
      beside.className = scope.name;
    }
    // A name left unused is a team's, not a sentence: "Barnet kan starte i
    // det kalenderår, det bliver 6 år gammelt", nor a list of names: "-
    // Selvforsvar", "- Selvudvikling", "- Kom i form!"
    beside.unusedName =
      unused === undefined
        ? blockName
        : unused.split(/\s+/).length <= 5 && bulletNames < 2
          ? unused
          : undefined;
    beside.levelsOnly =
      levelClasses > 0 &&
      classes.length - start === levelClasses &&
      unused !== undefined;
    beside.describesOnly =
      describing &&
      classes.length === start &&
      !namedHere &&
      beside.unusedName === undefined &&
      !beside.className &&
      !node.some(hasTimes);
    beside.unusedAge =
      unused === undefined
        ? blockAge
        : beside.unusedName !== undefined &&
            (beside.levelsOnly || scope.ageRange !== agesAtName) &&
            scope.ageRange &&
            isBounded(scope.ageRange)
          ? scope.ageRange
          : undefined;
    return beside;
  }

  walk(hoistWeekdays(tree), {});
  // The breaks the page gives, which its classes are next after, and whether
  // it keeps the schools' holidays, which go by the club's municipality
  const lines = linesOf(tree);
  // The days listed under a heading of days without training are breaks
  // too, up to a line without one: "DER ER INGEN TRÆNING" > "UGE 7 ONSDAG
  // D. 17/2"
  let listing = false;
  const sentences = lines.map(sentencesOf).flat();
  const breaks = sentences
    .map((sentence, i) => {
      // A label with its day on the line after it: "Første træning efter
      // ferie:" > "MANDAG d. 11 JANUAR 2027"
      const labelled =
        /:\s*$/.test(sentence) && !/\d/.test(sentence) && sentences[i + 1]
          ? `${sentence} ${sentences[i + 1]}`
          : sentence;
      const pause = breakOnLine(labelled, now, listing);
      listing = pause
        ? listing
        : /^(?:der\s+er\s+)?(?:ingen\s+træning|lukkedage|træningsfri)\b[^\d]*$/iu.test(
            sentence,
          );
      return pause;
    })
    .filter((pause) => pause !== undefined);
  const schoolHolidays = lines.some(keepsSchoolHolidays);
  return tidyClasses(classes, teamKey, sharing, {
    ...options,
    ages: { ...ageGroupsFromLines(lines), ...options.ages },
  }).map((parsed) =>
    pastBreaks(
      {
        ...parsed,
        ...((breaks.length || schoolHolidays) && { breaksGiven: true }),
        ...(schoolHolidays && { keepsSchoolHolidays: true }),
      },
      breaks,
    ),
  );
}

// A tree's lines, in order
const linesOf = (node: TextTree | TextTree[]): string[] =>
  typeof node === "string" ? [node] : node.flatMap(linesOf);

// The classes a schedule's lines made, with the usual length for those given
// only a start time, the ages and grades of the teams its key describes, the
// times of teams training with another, and each schedule once
function tidyClasses(
  classes: ParsedClass[],
  teamKey: Map<string, { name: string; description: string }>,
  sharing: { team: string; partner: string; weekdays?: Weekday[] }[],
  options: ParseClassesOptions,
): ParsedClass[] {
  // Classes given only a start time last as long as most others on the page
  const durations = classes.map(length).filter(Boolean);
  const count = (duration: number) =>
    durations.filter((d) => d === duration).length;
  const usual = durations.reduce(
    (best, duration) => (count(duration) > count(best) ? duration : best),
    60 * 60 * 1000,
  );
  for (const parsed of classes) {
    if (!length(parsed)) parsed.nextEnd = new Date(+parsed.nextStart + usual);
  }

  for (const parsed of classes) {
    // "Børn 5+6" is Børn 5 and Børn 6 together
    const combined = /^(.*?)(\d+)\s*\+\s*(\d+)$/.exec(parsed.className);
    const keys = (
      teamKey.has(keyName(parsed.className)) || !combined
        ? [parsed.className]
        : [combined[1] + combined[2], combined[1] + combined[3]]
    ).map((name) => teamKey.get(keyName(name)));
    if (!keys.every((key) => key !== undefined)) continue;

    // The team's number isn't a grade: "Voksen/unge 1 - Nye-5kyu"
    const described = keys.map((key) =>
      getAgeAndRankFromClassName(
        `${key!.name.replace(/\d+/g, "")} ${key!.description}`,
        options,
      ),
    );
    parsed.rankRange = union(described.map((d) => d.rankRange));
    const ages = described.map((d) => d.ageRange);
    if (ages.every(isBounded)) parsed.ageRange = union(ages);
  }

  // A class for the rest is for the grades above the day's classes for the
  // lowest: "Træning for 10-8 kyu" > "Træning for øvrige" is from 7 kyu
  for (const parsed of classes) {
    if (
      !/(?<!\p{L})øvrige$/iu.test(parsed.className) ||
      !anyGrade(parsed.rankRange)
    ) {
      continue;
    }
    const lowest = classes
      .filter(
        (other) =>
          other.weekday === parsed.weekday &&
          other.rankRange.max !== null &&
          (other.rankRange.min === null || other.rankRange.min <= -10),
      )
      .map((other) => other.rankRange.max!);
    if (lowest.length) {
      parsed.rankRange = { min: Math.max(...lowest) + 1, max: null };
    }
  }

  // Teams training with another for now get its times, on the days given
  for (const { team, partner, weekdays } of sharing) {
    // "voksne øvede" is "Voksne øvede"; "begyndere" is any begyndere team
    const partners = classes.filter(
      ({ weekday, className }) =>
        (!weekdays || weekdays.map(String).includes(weekday)) &&
        keyName(className) !== keyName(team) &&
        keyName(className).includes(keyName(partner)),
    );
    // …though the partner's instructors may not be this team's
    for (const { weekday, nextStart, nextEnd } of partners) {
      classes.push(weeklyClass(team, weekday, { nextStart, nextEnd }, options));
    }
  }

  // The same schedule shown twice, as in a footer repeated for mobile, or
  // the team's page above the club's footer: "Børneholdet" and "BØRN" at the
  // same times
  // …even with its instructors written differently, which then add up, each
  // by their fullest name: "Sensei Henrik Larsen" on one page, "Sensei
  // Henrik" on the other
  // …or its name worded differently, on a club's page for adults and its page
  // for children: "Kumite for alle: Børn og voksne" and "Kumite, Børn og
  // voksne", "Junior 2.kyu - Dan" and "Junior 2.kyu - sortbælter"
  const sameName = (name: string) =>
    name
      .toLowerCase()
      .replace(/sortbælte(?:r|rne)?/gu, "dan")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word && word !== "for" && word !== "alle")
      .join("")
      .replace(/e?hold(?:et)?$/, "");
  const kept = new Map<string, ParsedClass>();
  for (const parsed of classes) {
    const key = JSON.stringify({
      ...parsed,
      className: sameName(parsed.className),
      instructors: undefined,
    });
    const first = kept.get(key);
    if (!first) kept.set(key, { ...parsed });
    else if (parsed.instructors) {
      const names = [...(first.instructors ?? []), ...parsed.instructors];
      first.instructors = names.filter(
        (name, i) =>
          !names.some(
            (other, j) =>
              keyName(other).startsWith(keyName(name)) &&
              (keyName(other) !== keyName(name) || j < i),
          ),
      );
    }
  }
  // …or once more with a note in brackets, which says more: "Børnehold" and
  // "Børnehold (fra 6 år)" at the same times. The noted one is kept, with the
  // other's instructors if it has none
  const finished = finish([...kept.values()], options);
  const noted = (parsed: ParsedClass) =>
    finished.find(
      (other) =>
        other.weekday === parsed.weekday &&
        +other.nextStart === +parsed.nextStart &&
        +other.nextEnd === +parsed.nextEnd &&
        other.className.startsWith(`${parsed.className} (`),
    );
  for (const parsed of finished) {
    const other = noted(parsed);
    if (other && !other.instructors) other.instructors = parsed.instructors;
  }
  // A team closed to new members isn't one to join: "Special træning,
  // lukket hold"
  return finished.filter(
    (parsed) => !noted(parsed) && !/\blukket hold\b/i.test(parsed.className),
  );
}

// A team's instructors on the days they teach it: "Sempai Nikolaj (tors)",
// "Sempai Marcus (tirs)" for Tuesday's and Thursday's class. The others
// teach every day
const instructorDays: Record<string, WeekdayStr> = {
  man: "MO",
  tir: "TU",
  ons: "WE",
  tor: "TH",
  fre: "FR",
  lør: "SA",
  søn: "SU",
};
const instructorDayRE = /\s*\((man|tir|ons|tor|fre|lør|søn)\p{L}*\.?\)$/iu;
const onItsDay = (parsed: ParsedClass): ParsedClass => {
  if (!parsed.instructors?.some((name) => instructorDayRE.test(name))) {
    return parsed;
  }
  const instructors = parsed.instructors
    .filter((name) => {
      const day = instructorDayRE.exec(name)?.[1].toLowerCase();
      return !day || instructorDays[day] === parsed.weekday;
    })
    .map((name) => name.replace(instructorDayRE, ""));
  return { ...parsed, instructors };
};

// A class in even or odd weeks only, as its name says: "Kobudo (lige
// uger)", "Dangradueringstræning hver 2. mandag i lige uger". Its next time
// is in the next of those weeks, by Denmark's week numbers. Both, "lige og
// ulige uger", is every week
const inItsWeeks = (parsed: ParsedClass): ParsedClass => {
  const name = parsed.className;
  if (/\bu?lige\s+og\s+u?lige\s+uger\b/i.test(name)) return parsed;
  const [weeks, odd] = /\b(u)?lige\s+uger\b/i.exec(name) ?? [];
  if (!weeks) return parsed;
  // Week 53 and week 1 are both odd: "lige uger" after week 53 is week 2
  const copenhagen = { in: tz("Europe/Copenhagen") };
  let shift = 0;
  while (
    getISOWeek(addWeeks(parsed.nextStart, shift, copenhagen)) % 2 !==
    (odd ? 1 : 0)
  ) {
    shift++;
  }
  return {
    ...parsed,
    nextStart: new Date(+addWeeks(parsed.nextStart, shift, copenhagen)),
    nextEnd: new Date(+addWeeks(parsed.nextEnd, shift, copenhagen)),
  };
};
// A club's break, as its calendar names it: "Juleferie", "Juleferie Lukket",
// "Efterårsferie - ingen træning", "Træningsfri", "Klubben er lukket". Not
// training in the holidays, "Sommerferie-træning", nor the day one starts,
// "Sommerferie starter", nor a break for some of its teams: "Vinterferie på
// børne- og juniorhold", "INGEN TRÆNING NYBEGYNDERE", nor the holiday's
// activities: "Aktiv ferie i uge 7". A break with training now and then is
// one: "Juleferie kun træning ved opslag i kalender", as is a day's training
// cancelled: "Træningen er aflyst", "Træning AFLYST pga. Opvisninger". A
// pause is a holiday: "Den ordinære holdtræning holder julepause"
export const isBreak = (title: string) => {
  const text = title.toLowerCase();
  const cancelled =
    /(?<!\p{L})træning(?:en)?\s+(?:er\s+)?aflyst|aflyst\s+træning(?!\p{L})/u;
  const rest = text.replace(
    new RegExp(
      `ingen (?:\\p{L}+ )?træning|træningsfri|kun træning (?:ved|efter) \\p{L}+|(?:hold)?træning(?:en)? holder|${cancelled.source}`,
      "gu",
    ),
    "",
  );
  return (
    (cancelled.test(text) ||
      /ferie(?:n|rne)?(?!\p{L})|(?:jule|sommer|vinter|påske|efterårs)pause(?!\p{L})|ingen (?:\p{L}+ )?træning|træningsfri|(?:klubben|dojo(?:en)?|hallen|vi)\s+(?:er\s+|holder\s+)?lukket|^lukket(?!\p{L})/u.test(
        text,
      )) &&
    !/træning|start|slut|hold(?:et)?(?!\p{L})|børn|junior|mini|voksen|ungdom|begynder|tilmeld|aktiv\s+ferie/u.test(
      rest,
    )
  );
};

interface Break {
  start: Date;
  end?: Date;
}

// A class next after the breaks it falls in: one whose next time is in the
// Christmas holidays is next in the first of its weeks after them
function pastBreaks<Class extends ParsedClass>(
  parsed: Class,
  breaks: Break[],
): Class {
  const copenhagen = { in: tz("Europe/Copenhagen") };
  // A break without an end is its day
  const endOf = (pause: Break) =>
    pause.end ?? endOfDay(pause.start, copenhagen);
  let next = parsed;
  // A year of weeks at most, for a club closed for good
  for (let week = 0; week < 53; week++) {
    const during = breaks.some(
      (pause) => pause.start <= next.nextStart && next.nextStart < endOf(pause),
    );
    if (!during) break;
    next = inItsWeeks({
      ...next,
      nextStart: new Date(+addWeeks(next.nextStart, 1, copenhagen)),
      nextEnd: new Date(+addWeeks(next.nextEnd, 1, copenhagen)),
    }) as Class;
  }
  return next;
}

// A page's line saying the club keeps the schools' holidays: "Ferieperioden i
// træningen følger folkeskolens feriekalender", "Vi har lukket på helligdage
// og i skolernes ferie", "bortset fra skoleferier og helligdage", "lukket i
// skolernes efterårsferie, vinterferie, påskeferie", "ingen træning når
// skolerne holder ferie", "Alle dage hvor skolebørn har fri, er der heller
// ikke træning". Not for some of its teams: "Der er ikke træning på
// børneholdene i skoleferierne"
export const keepsSchoolHolidays = (line: string) =>
  /skole(?:rnes|ns)?\s+\p{L}*ferie|skoleferie|skolens\s+feriedage|ferieplanen\s+for\s+skolerne|folkeskolens\s+feriekalender|skolerne\s+holder\s+(?:ferie|fri)|skolebørn\s+har\s+fri/iu.test(
    line,
  ) &&
  /følger|lukket|ingen\s+træning|ikke\s+træning|bortset\s+fra|uden\s*for/i.test(
    line,
  ) &&
  !/(?<!skole)børn|junior|voksne|mini|ungdom|hold(?:et|ene)?(?!\p{L})/iu.test(
    line,
  );

// Classes next after the breaks their clubs' calendars give, and the breaks
// of every club, which give no club
export function afterBreaks<Class extends ParsedClass & { sourceId: string }>(
  classes: Class[],
  breaks: (Break & { sourceId?: string })[],
): Class[] {
  return classes.map((parsed) =>
    pastBreaks(
      parsed,
      breaks.filter(
        (pause) => !pause.sourceId || pause.sourceId === parsed.sourceId,
      ),
    ),
  );
}

// The week of a municipality's winter holiday, by a postcode in it: week 8 in
// North Jutland but Mariagerfjord and Møldrup, and west and south of
// Copenhagen from Rødovre to Stevns; week 6 on Bornholm; week 7 elsewhere.
// By the municipalities' plans for 2027, which hardly change from year to
// year. Without a postcode, either of weeks 7 and 8
const winterWeek8 = new Set([
  // Rødovre, Glostrup, Albertslund, Vallensbæk, Ishøj, Høje-Taastrup, Greve
  // and Solrød
  ..."2610 2600 2620 2625 2665 2635 2630 2640 2670 2690 2680 4622".split(" "),
  // Køge, Roskilde, Lejre and Stevns
  ..."4600 4623 4632 4681 4000 4030 4040 4130 4621 4320 4330 4060 4070".split(
    " ",
  ),
  ..."4660 4652 4671 4672 4673".split(" "),
]);
const winterWeeks = (zip?: string): [number, number] => {
  if (!zip) return [7, 8];
  if (/^37\d\d$/.test(zip)) return [6, 6];
  if (
    winterWeek8.has(zip) ||
    (/^9\d{3}$/.test(zip) && !/^(?:9500|9510|9550|9560|9632)$/.test(zip))
  ) {
    return [8, 8];
  }
  return [7, 7];
};

// When the schools are on holiday, and many clubs with them, around a year
// in the municipality of a postcode: the autumn holiday in week 42,
// Christmas from the 20th of December until the Monday after New Year, the
// winter holiday in its week, Easter week and the summer holiday from the
// Saturday before week 27 until week 33
export function commonHolidays(year: number, zip?: string) {
  const day = (y: number, month: number, date: number) =>
    new TZDate(y, month, date, "Europe/Copenhagen");
  const monday = (y: number, week: number) =>
    startOfISOWeek(setISOWeek(day(y, 0, 4), week));
  const newYear = day(year + 1, 0, 1);
  const easter = easterSunday(year);
  const [firstWinterWeek, lastWinterWeek] = winterWeeks(zip);
  return [
    {
      name: "vinterferie",
      start: monday(year, firstWinterWeek),
      end: monday(year, lastWinterWeek + 1),
    },
    { name: "påskeferie", start: addDays(easter, -6), end: addDays(easter, 2) },
    {
      name: "sommerferie",
      start: addDays(monday(year, 27), -2),
      end: monday(year, 33),
    },
    { name: "efterårsferie", start: monday(year, 42), end: monday(year, 43) },
    {
      name: "juleferie",
      start: day(year, 11, 20),
      end: addDays(newYear, (8 - newYear.getDay()) % 7 || 7),
    },
  ];
}

// The school holidays around a date in the municipality of a postcode
const schoolHolidaysAround = (date: Date, zip?: string) => {
  const year = new TZDate(date, "Europe/Copenhagen").getFullYear();
  return [year - 1, year, year + 1].map((y) => commonHolidays(y, zip)).flat();
};

// The holiday a class is next in, for a club that doesn't say when it's
// closed: "juleferie" for a class on the 29th of December
export const likelyBreak = (nextStart: Date, zip?: string) =>
  schoolHolidaysAround(nextStart, zip).find(
    ({ start, end }) => start <= nextStart && nextStart < end,
  )?.name;

// A break that gives only the day its holiday starts lasts the holiday, as
// the schools in its club's municipality have it: Ashihara Karate Aarhus's
// calendar's "18. December: Juleferie"
export function throughHoliday<Pause extends Break & { title: string }>(
  pause: Pause,
  zip?: string,
): Pause {
  const name = /(?:vinter|påske|sommer|efterårs|jule)ferie/iu
    .exec(pause.title)?.[0]
    .toLowerCase();
  if (!name || (pause.end && differenceInHours(pause.end, pause.start) > 24)) {
    return pause;
  }
  const holiday = schoolHolidaysAround(pause.start, zip).find(
    (holiday) =>
      holiday.name === name &&
      holiday.end > pause.start &&
      differenceInCalendarDays(holiday.start, pause.start) < 14,
  );
  return holiday ? { ...pause, end: holiday.end } : pause;
}

// The trainings a club's calendar has in its own break, as one-off classes in
// their weeks: Hillerød Karate Do-Kai's "juleferietræning 16.00-17.30" in its
// "Juleferie kun træning ved opslag i kalender". Not those listed with the
// events, as seminars are, nor the cancelled
export function trainingsInBreaks(
  events: {
    title: string;
    start: Date;
    end?: Date;
    sourceId: string;
    url?: string;
  }[],
  breaks: (Break & { sourceId?: string })[],
  now: Date,
) {
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Copenhagen",
    weekday: "short",
  });
  return events
    .filter(
      (event): event is typeof event & { end: Date } =>
        !!event.end &&
        event.start >= now &&
        differenceInCalendarDays(event.start, now) < 21 &&
        /træning/iu.test(event.title) &&
        !/aflyst/iu.test(event.title) &&
        !isBreak(event.title) &&
        !isForListing(event) &&
        breaks.some(
          (pause) =>
            pause.sourceId === event.sourceId &&
            pause.start <= event.start &&
            event.start < (pause.end ?? endOfDay(pause.start)),
        ),
    )
    .map((event) => {
      // Without the times the title repeats: "juleferietræning 18-19.30"
      const className = event.title
        .replace(
          /\s*(?:kl\.?\s*)?\d{1,2}(?:[.:]\d{2})?\s*[-–]\s*\d{1,2}(?:[.:]\d{2})?\s*$/u,
          "",
        )
        .trim();
      const { ageRange, rankRange } = getAgeAndRankFromClassName(className, {});
      return {
        className: className[0].toUpperCase() + className.slice(1),
        weekday: weekday
          .format(event.start)
          .slice(0, 2)
          .toUpperCase() as WeekdayStr,
        nextStart: event.start,
        nextEnd: event.end,
        ageRange,
        rankRange,
        type: classType(className),
        sourceId: event.sourceId,
        url: event.url,
        oneOff: true as const,
      };
    });
}

// Classes next after their municipality's school holidays, for the clubs
// whose pages say they keep them
export function afterSchoolHolidays<
  Class extends ParsedClass & { zip?: string },
>(classes: Class[], now: Date): Class[] {
  return classes.map((parsed) =>
    parsed.keepsSchoolHolidays
      ? pastBreaks(parsed, schoolHolidaysAround(now, parsed.zip))
      : parsed,
  );
}

// Easter Sunday in a year, by the Gregorian computus
function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h =
    (19 * a +
      b -
      Math.floor(b / 4) -
      Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) +
      15) %
    30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new TZDate(
    year,
    Math.floor((h + l - 7 * m + 114) / 31) - 1,
    ((h + l - 7 * m + 114) % 31) + 1,
    "Europe/Copenhagen",
  );
}

// Denmark's public holidays in a year, and Christmas Eve and New Year's Eve,
// when the clubs and the halls they train in are closed: each a break of its
// day. Maundy Thursday, Good Friday, Easter Monday, Ascension Day and Whitsun
// go by Easter
export function danishHolidays(year: number): Break[] {
  const day = (month: number, date: number) =>
    new TZDate(year, month, date, "Europe/Copenhagen");
  const easter = easterSunday(year);
  return [
    day(0, 1),
    ...[-3, -2, 0, 1, 39, 49, 50].map((days) => addDays(easter, days)),
    day(11, 24),
    day(11, 25),
    day(11, 26),
    day(11, 31),
  ].map((start) => ({ start, end: addDays(start, 1) }));
}

export const renderClasses = (
  node: Parameters<typeof renderTextTree>[0],
  now: Date,
  options?: ParseClassesOptions,
) => parseClassesSchedulesTree(renderTextTree(node), now, options);

export type AgeGroups = Partial<
  Record<
    "mini" | "kids" | "børn" | "junior" | "ungdom" | "voksne" | "master",
    Range
  >
>;
const ageGroupREs: Record<keyof AgeGroups, RegExp> = {
  // …and the toddlers: "Tumlingehold"
  mini: /\bmini|tumling/i,
  // A club's "Kids" team, named apart from its children: "TOKON Kids",
  // "NinjaKidz"
  kids: /kid(?:s|zz?)\b/i,
  // "Minibørn" are the minis. …and Klubmodul's team codes: "Fri træning VOK"
  børn: /(?<!mini[- ]?)børn|\bbør\b|\bbarn\b/i,
  junior: /junior/i,
  // …and "Ung / voksen"
  ungdom: /\bung(?:e|dom)?\b|ungdoms/i,
  voksne: /voks(?:e)?n|\bvok\b|senior/i,
  master: /master|veteran/i,
};
// The ages a class's name and page leave out, from the club's groups it
// names: "Voksentræning" is the club's adults, "Børn og voksne" its children
// and adults together, "Børn 11+ år" a child still. A class naming a group
// the club's ages leave out, or families, stays as it is
export function ageFromAgeGroups(
  className: string,
  ageRange: Range,
  ageGroups: AgeGroups,
): Range {
  // Who a class is shared with isn't who it's for: "Kata træning fælles med
  // voksenholdet" is the children's too
  const name = className.replace(/\s*\bfælles(?:træning)? med\b.*$/i, "");
  if (/famili|forældre/i.test(name)) return ageRange;
  const ranges = (Object.keys(ageGroupREs) as (keyof AgeGroups)[])
    .filter((group) => ageGroupREs[group].test(name))
    .map((group) => ageGroups[group]);
  if (
    !ranges.length ||
    !ranges.every((range): range is Range => range !== undefined)
  ) {
    return ageRange;
  }
  const group = union(ranges);
  // The group's bound where the class's own ages don't give one, and it fits
  // them: "Børn 15+ år" isn't capped at a børn group of 7-14
  const fits = (min: number | null, max: number | null) =>
    min === null || max === null || min <= max;
  return {
    min: ageRange.min ?? (fits(group.min, ageRange.max) ? group.min : null),
    max: ageRange.max ?? (fits(ageRange.min, group.max) ? group.max : null),
  };
}
// The club's age groups, from short sentences on its page that say who a
// team is for, for its classes named only by their group: "Børn- og
// juniorhold er fra 8 - 14 år", "Aldersgruppen på børneholdene er Ca. 7-11
// år". Not the ages beside a team's name, which can be a part of the group:
// "Børn 6-8 år" beside "Børnehold øvet 9-14 år". A sentence naming one group
// is believed over one naming several
function ageGroupsFromLines(lines: string[]): AgeGroups {
  const told = lines
    .flatMap((line) => line.split(/(?<=\.)\s+(?=\p{Lu})/u))
    .filter(
      (line) =>
        /\ber (?:for \S+ )?fra\b|\baldersgruppen\b/i.test(line) &&
        line.split(/\s+/).length <= 12 &&
        !/famili|forældre|\+\s*barn/i.test(line),
    )
    .map((line) => ({
      groups: (Object.keys(ageGroupREs) as (keyof AgeGroups)[]).filter(
        (group) => ageGroupREs[group].test(line),
      ),
      ageRange: getAgeAndRankFromClassName(line).ageRange,
    }))
    .filter(({ groups, ageRange }) => groups.length && isBounded(ageRange));
  const ageGroups: AgeGroups = {};
  for (const group of Object.keys(ageGroupREs) as (keyof AgeGroups)[]) {
    const naming = told.filter(({ groups }) => groups.includes(group));
    const alone = naming.filter(({ groups }) => groups.length === 1);
    const ranges = (alone.length ? alone : naming).map((t) => t.ageRange);
    if (ranges.length) ageGroups[group] = union(ranges);
  }
  return ageGroups;
}

// …for each of a parse's classes
const withAgeGroups =
  ({ ages }: ParseClassesOptions) =>
  (parsed: ParsedClass): ParsedClass =>
    ages
      ? {
          ...parsed,
          ageRange: ageFromAgeGroups(parsed.className, parsed.ageRange, ages),
        }
      : parsed;

// Fitplan, a WordPress timetable: each class an item with its title, hours
// and coach, and a pop-up giving its weekday: "tirsdag"
export function parseFitplan(
  page: string | CheerioAPI,
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const $ = typeof page === "string" ? cheerio.load(page) : page;
  const classes = $(".fitplan-planning-item")
    .toArray()
    .map((item): ParsedClass | null => {
      const text = (selector: string) =>
        $(item).find(selector).first().text().replace(/\s+/g, " ").trim();
      const className = text(".fitplan-planning-item-title");
      const weekday =
        rruleWeekdaysByFullDanishName[
          text(".fitplan-planning-modal-hour span").toLowerCase()
        ];
      const timeRange = safeParseTimeRange(
        `${text(".fitplan-planning-item-hour-start")}-${text(".fitplan-planning-item-hour-finish")}`,
        now,
      );
      if (!className || !weekday || !timeRange) return null;
      // "Kristian og Emilie", "Annie & Kristian"
      const instructors = splitInstructors(
        text(".fitplan-planning-item-coach-name").replace(/\s*&\s*/g, " og "),
      );
      return weeklyClass(
        className,
        weekday,
        getNextStartAndEnd(timeRange, weekday, now),
        options,
        { instructors },
      );
    })
    .filter((parsed) => parsed !== null);
  return finish(classes, options);
}

// Dansk Karate Organisation's schools' timetables (karate.dk): a script
// (#organization_schedule_data) listing each class on a date of its
// weekday, with its hours, its ages and its instructors. Not the slots
// whose sessions are in the school's calendar: "Specialtræning", "Se DOJO
// Kalender"
export function parseOrganizationSchedule(
  page: string | CheerioAPI,
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const $ = typeof page === "string" ? cheerio.load(page) : page;
  const data = $("#organization_schedule_data").text().trim();
  if (!data) return [];
  // With commas before closing brackets: `"teacher": "", }`
  const entries = JSON.parse(data.replace(/,(\s*[\]}])/g, "$1")) as {
    date: string;
    start_time: string;
    end_time: string;
    title: string;
    level: string;
    notes: string;
    teacher: string;
    second_teacher: string;
  }[];
  const classes = entries
    .filter((entry) => !/kalender/i.test(entry.notes))
    .map((entry): ParsedClass | null => {
      const clean = (text: string) => text.replace(/\s+/g, " ").trim();
      const level = clean(entry.level);
      const className = clean(entry.title) + (level ? ` (${level})` : "");
      const day = new Date(`${entry.date.slice(0, 10)}T12:00:00Z`).getUTCDay();
      // Date's weeks start on Sunday
      const weekday = rruleWeekdays[(day + 6) % 7];
      const timeRange = safeParseTimeRange(
        `${entry.start_time}-${entry.end_time}`,
        now,
      );
      if (!weekday || !timeRange) return null;
      const instructors = [entry.teacher, entry.second_teacher]
        .map(clean)
        .filter(Boolean);
      return weeklyClass(
        className,
        weekday,
        getNextStartAndEnd(timeRange, weekday, now),
        options,
        { instructors },
      );
    })
    .filter((parsed) => parsed !== null);
  return finish(classes, options);
}

// Klubmodul's team plan (/cms/teamoverviewplan.aspx): a column per weekday
// (id="monday" …) of team cards, each with a name, a time, an age range and
// a description
export function parseKlubmodulTeamPlan(
  page: string | CheerioAPI,
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const $ = typeof page === "string" ? cheerio.load(page) : page;
  const cardText = (card: Parameters<typeof $>[0], selector: string) =>
    $(card).find(selector).first().text().replace(/\s+/g, " ").trim();
  // The names that several of the plan's teams share, each told apart by its
  // description: Sportskarate.dk's "Børn & unge" teams B1, B2 and B3 are
  // "Børnehold 6-8 år", "Børn og unge 9-11 år" and "Børn og unge 12-15 år"
  const descriptionsByTeam = new Map<string, Set<string>>();
  for (const card of $(".team-item-wrapper").toArray()) {
    const team = cardText(card, ".team-header > span.bold");
    descriptionsByTeam.set(
      team,
      (descriptionsByTeam.get(team) ?? new Set()).add(
        cardText(card, ".team-text"),
      ),
    );
  }
  const classes = $(".weekday[id]")
    .toArray()
    .flatMap((day) => {
      const weekday = rruleWeekdaysByFullDanishName[$(day).attr("id")!];
      if (!weekday) return [];
      return $(day)
        .find(".team-item-wrapper")
        .toArray()
        .map((card): ParsedClass | null => {
          const text = (selector: string) => cardText(card, selector);
          // "Tiger | TIG": the team code isn't part of the name
          const team = text(".team-header > span.bold");
          const time = timeRangeRE.exec(text(".team-time"));
          const timeRange = time && safeParseTimeRange(time[0], now);
          const description = text(".team-text");
          // Memberships and prices set up as teams aren't classes:
          // "Studierabat", "Passive Børn", and København Karateklub's
          // "Voksne" for its "Æresmedlemmer"
          if (
            !team ||
            !timeRange ||
            timeRange.end <= timeRange.start ||
            /rabat|kontingent|medlemskab|^passiv/i.test(team) ||
            /^æresmedlem/i.test(description)
          ) {
            return null;
          }

          // The description up to a "...", which cuts off what it says about
          // the team: "Børn 6-13 år, begyndere... op til 35 deltagere"
          const named = description.split(/\.{3}|…/)[0].trim();
          // A description short enough to be a name, not a sentence about
          // the team: "SIHRU holdet er for 40+...."
          const isShortName =
            named.length > 0 &&
            named.length <= 60 &&
            !/\ber\b/i.test(named) &&
            !isProse(named);
          // A description that spells out the team's name is its name:
          // "Børn" > "Børn, 9. ho - 8.kyu". So is one that tells a team
          // from others of its name: København Karateklub's three
          // "Begyndere" are "Børn 6-13 år, begyndere", "Ungdom, begynder"
          // and "Voksne, begyndere - 8. ho"
          const className =
            isShortName &&
            ((named.length > team.length &&
              named.toLowerCase().startsWith(team.toLowerCase())) ||
              descriptionsByTeam.get(team)!.size > 1)
              ? named
              : team;
          // Listed even when the club hides them, once each: "Per Hansen / Lars
          // Nielsen"
          const instructors = [
            ...new Set(splitInstructors(text(".team-instruk"))),
          ];
          const ageFrom = Number($(card).attr("agefrom"));
          const ageTo = Number($(card).attr("ageto"));
          // The description can give them before the card does: "Børn 8-13
          // årTræning mandag og onsdag …" on a card for 7 - 60 år
          const leadingAge = /^\p{L}+\s+\d+\s*-\s*\d+\s*år/u.exec(description);
          const cardAge = getAgeAndRankFromClassName(
            leadingAge ? leadingAge[0] : `${ageFrom} - ${ageTo} år`,
          ).ageRange;
          // The description can give the grades, unless the name does:
          // "RIKAI +13 år 3-2-1kyu" (as words: not the "dan" of "Sådan")
          const descriptionGrades =
            /(?:\d|(?<!\p{L}))(?:kyu|mon|dan)(?!\p{L})|(?<!\p{L})nye(?!\p{L})|øvede/iu.test(
              description,
            )
              ? getAgeAndRankFromClassName(description, options).rankRange
              : undefined;

          return weeklyClass(
            className,
            weekday,
            getNextStartAndEnd(timeRange, weekday, now),
            options,
            { ageRange: cardAge, rankRange: descriptionGrades, instructors },
          );
        })
        .filter((parsed) => parsed !== null);
    });

  // One and the same instructor on every class is a club that hasn't set
  // its instructors up, not who teaches
  const [first] = classes;
  if (
    classes.length > 1 &&
    classes.every(
      (c) =>
        c.instructors?.length === 1 &&
        c.instructors[0] === first.instructors?.[0],
    )
  ) {
    for (const c of classes) delete c.instructors;
  }
  // A team in two of the club's groups is on the plan twice, alike in every
  // way: København Karateklub's "Voksne, 8. kyu - 1. kyu". And two teams of
  // one name, time and ages are one class, as the one that gives its grades
  // has it: Hillerød's "Nye voksne" nv1, and nv2 "til og med graduerede 4. kyu"
  const sameClass = (c: ParsedClass) =>
    JSON.stringify([
      c.className,
      c.weekday,
      c.nextStart,
      c.nextEnd,
      c.ageRange,
      c.type,
    ]);
  const givesGrades = (c: ParsedClass) => !anyGrade(c.rankRange);
  // A team to sign up to for a trial, or to join later, during other teams'
  // classes is theirs: Sportskarate's "Prøvetræning" across its children's
  // teams, Haslev's "NY ELEV i JANUAR" at its Børnehold's times
  const signUp = (c: ParsedClass) =>
    /^(?:prøve(?:træning|time)|ny(?:e)? elev(?:er)?)\b/i.test(c.className) &&
    classes.some(
      (other) =>
        other !== c &&
        other.weekday === c.weekday &&
        other.nextStart < c.nextEnd &&
        other.nextEnd > c.nextStart,
    );
  const kept = classes.filter(
    (c, i) =>
      !signUp(c) &&
      !classes.some(
        (other, j) =>
          sameClass(other) === sameClass(c) &&
          ((givesGrades(other) && !givesGrades(c)) ||
            (j < i && JSON.stringify(other) === JSON.stringify(c))),
      ),
  );
  return finish(kept, options);
}

// A training session in a club's calendar, for the teams it names
interface Session {
  className: string;
  teams: string[];
  start: Date;
  end: Date;
  instructors?: string[];
}

// Weekly classes from a club's calendar: a class's sessions recurring on a
// weekday at the same times make a class. A session that doesn't recur is a
// one-off, not a class. A calendar that marks the club's breaks says when
// it's closed, unless it's said not to
function parseRecurringSessions(
  sessions: Session[],
  now: Date,
  options: ParseClassesOptions,
  breaksGiven = true,
): ParsedClass[] {
  const given = {
    ...((breaksGiven || options.keepsSchoolHolidays) && {
      breaksGiven: true as const,
    }),
    ...(options.keepsSchoolHolidays && { keepsSchoolHolidays: true as const }),
  };
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Copenhagen",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  const recurring = new Map<
    string,
    {
      className: string;
      teams: string[];
      weekday: Weekday;
      start: Date;
      end: Date;
      instructors?: string[];
      count: number;
    }
  >();
  for (const { className, teams, start, end, instructors } of sessions) {
    // Not a cancelled session: "AFLYST: Kamp Træning"
    if (start < now || /aflyst/i.test(className)) continue;
    const [day, startTime] = local.format(start).split(" ");
    // "Kobudo ALLE" and "Kobudo Alle" are one class
    const key = [
      className.toLowerCase(),
      day,
      startTime,
      local.format(end),
    ].join("|");
    const known = recurring.get(key);
    if (known) {
      known.count++;
      // The next session's instructors, who may stand in for once
      if (start < known.start)
        Object.assign(known, { start, end, instructors });
    } else {
      recurring.set(key, {
        className,
        teams,
        weekday: rruleWeekdaysByFullDanishName[day.toLowerCase()],
        start,
        end,
        instructors,
        count: 1,
      });
    }
  }
  return [...recurring.values()]
    .filter((session) => session.count > 1 && session.weekday)
    .map(({ className, teams, weekday, start, end, instructors }) => {
      // Each team's ages and grades, its ages by the club's groups too:
      // "Basis børn" is the club's children
      const byTeam = teams.map((team) => {
        const named = getAgeAndRankFromClassName(team, options);
        return options.ages
          ? {
              ...named,
              ageRange: ageFromAgeGroups(team, named.ageRange, options.ages),
            }
          : named;
      });
      // Each team's ages, unless the session's name gives them: "9-15 år"
      // with "15+ år" is 9 and up
      const parsed = weeklyClass(
        className,
        weekday,
        { nextStart: start, nextEnd: end },
        options,
        { ageRange: union(byTeam.map((team) => team.ageRange)), instructors },
      );
      // Open to all its teams' grades, which come before what the session
      // is, "Øvede" on a children's team being their grades, or if that's
      // every grade, to what the session is: "Øvede" for "GKK Voksenhold 15+
      // år"
      const teamGrades = union(byTeam.map((team) => team.rankRange));
      return anyGrade(teamGrades)
        ? { ...parsed, ...given }
        : { ...parsed, rankRange: teamGrades, ...given };
    });
}

// Weekly classes from Holdsport's activities (/activities?club_id=…): each
// training session is an activity naming its teams
export function parseHoldsportActivities(
  activities: {
    start: string | Date;
    end: string | Date | null;
    title: string;
    event_type: number;
    color?: string;
  }[],
  now: Date,
  {
    // Holdsport's training type is 2, but clubs can define their own, known
    // by their colour: "#06fb00"
    trainingTypes = [2],
    trainingColors = [],
    ...options
  }: ParseClassesOptions & {
    trainingTypes?: number[];
    trainingColors?: string[];
  } = {},
): ParsedClass[] {
  const sessions = activities
    // Training, not events
    .filter(
      (activity) =>
        (trainingTypes.includes(activity.event_type) ||
          trainingColors.includes(holdsportColor(activity.color ?? ""))) &&
        activity.end,
    )
    .map((activity): Session => {
      const $ = cheerio.load(activity.title);
      const text = (selector: string) =>
        $(selector).first().text().replace(/\s+/g, " ").trim();
      // A session can be for several teams, in any order: "GKK Børnehold
      // 9-15 år, GKK Voksenhold 15+ år"
      const teams = text(".team_names")
        .split(/\s*,\s*/)
        .filter(Boolean)
        .sort();
      // What the session is, besides training: "Øvede - Træning"
      const label = text(".inner_event_wrapper > div")
        .replace(text(".event_time"), "")
        .trim()
        // A reminder after it: "Fri træning - tilmelding pårkævet!"
        .replace(/\s+-\s+[^-]*!$/, "")
        // …but not from a name: "Fri træning", "Kobudo - Selvforsvar -
        // kamptræning"
        .replace(/(?:^|\s*-\s*)træning\s*$/i, "")
        .trim();
      return {
        // Named by what the session is, or else by its teams
        className: label || teams.join(" + "),
        teams,
        start: new Date(activity.start),
        end: new Date(activity.end!),
      };
    })
    .filter((session) => session.teams.length);
  return parseRecurringSessions(sessions, now, options);
}

// A Holdsport colour as six hex digits in lower case. Some clubs' calendars
// add a transparency to it, "#2eab6126", others don't, "#2EAB61"
const holdsportColor = (color: string) => color.slice(0, 7).toLowerCase();
// Holdsport's own activity types, each with the same colour in every club.
// Types a club defines have colours of their own, and no number to be had
const holdsportTypesByColor: Record<string, number> = {
  "#287fb8": 1,
  // Training
  "#2eab61": 2,
  "#f1c410": 3,
  "#e6391f": 4,
  "#8e59a0": 5,
  "#344a5d": 7,
  "#ff69b4": 9,
};

// A LiveView page as its replies leave it: the first reply renders all of
// it, and each one after only what changed. A port of LiveView 1.2's merging
// and rendering (assets/js/phoenix_live_view/rendered.js), without what it
// does for the DOM. A rendered part has its static strings under "s", or the
// number of a template under "p" or of a component whose strings it shares,
// and its dynamic parts under "0", "1", …; a list has its entries under "k";
// components are under "c" by number
// JSON from the server, its parts told apart as they're used
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LiveRendered = { [key: string]: any };
const isLiveObject = (value: unknown): value is LiveRendered =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export class LiveView {
  rendered: LiveRendered = {};
  merge(diff: LiveRendered) {
    const { c: newComponents, ...rest } = diff;
    if (rest.s !== undefined) this.rendered = rest;
    else this.mergeInto(this.rendered, rest);
    this.rendered.c ??= {};
    if (newComponents) {
      const oldComponents = this.rendered.c;
      const found: LiveRendered = {};
      for (const cid in newComponents) {
        found[cid] = this.findComponent(
          cid,
          newComponents,
          oldComponents,
          found,
        );
      }
      Object.assign(oldComponents, found);
    }
  }
  // A component's new state: its diff merged into its old state, or into the
  // component whose strings it shares, new (a positive number) or old
  private findComponent(
    cid: string,
    newComponents: LiveRendered,
    oldComponents: LiveRendered,
    found: LiveRendered,
  ): LiveRendered {
    if (found[cid]) return found[cid];
    const diff = newComponents[cid];
    const shared = diff.s;
    if (typeof shared === "number") {
      const template =
        shared > 0
          ? this.findComponent(
              String(shared),
              newComponents,
              oldComponents,
              found,
            )
          : oldComponents[-shared];
      found[cid] = { ...this.cloneMerge(template, diff), s: template.s };
    } else {
      found[cid] =
        shared !== undefined || oldComponents[cid] === undefined
          ? diff
          : this.cloneMerge(oldComponents[cid], diff);
    }
    return found[cid];
  }
  private mergeInto(target: LiveRendered, source: LiveRendered) {
    if (source.k) return this.mergeKeyed(target, source);
    for (const key in source) {
      const value = source[key];
      if (
        isLiveObject(value) &&
        value.s === undefined &&
        isLiveObject(target[key])
      ) {
        this.mergeInto(target[key], value);
      } else {
        target[key] = value;
      }
    }
  }
  // A list's entries: new ones, changed ones, ones moved from another place
  // (a number, or the number and what changed), and its count
  private mergeKeyed(target: LiveRendered, source: LiveRendered) {
    const before = source.k.km ? structuredClone(target) : target;
    for (const [i, entry] of Object.entries(source.k)) {
      if (i === "kc" || i === "km") continue;
      if (Array.isArray(entry)) {
        target.k[i] = before.k[entry[0]];
        this.mergeInto(target.k[i], entry[1]);
      } else if (typeof entry === "number") {
        target.k[i] = before.k[entry];
      } else if (isLiveObject(entry)) {
        target.k[i] ??= {};
        this.mergeInto(target.k[i], entry);
      }
    }
    for (let i = source.k.kc; i < target.k.kc; i++) delete target.k[i];
    target.k.kc = source.k.kc;
    if (source.p) target.p = source.p;
  }
  private cloneMerge(target: LiveRendered, source: LiveRendered) {
    if (source.k) {
      const merged = structuredClone(target);
      this.mergeKeyed(merged, source);
      return merged;
    }
    const merged: LiveRendered = { ...target, ...source };
    for (const key in merged) {
      const value = source[key];
      const targetValue = target[key];
      if (
        isLiveObject(value) &&
        value.s === undefined &&
        isLiveObject(targetValue)
      ) {
        merged[key] = this.cloneMerge(targetValue, value);
      } else if (value === undefined && isLiveObject(targetValue)) {
        merged[key] = this.cloneMerge(targetValue, {});
      }
    }
    return merged;
  }
  // The page's HTML. Like LiveView, this keeps the strings a part takes from
  // a template, which later diffs leave out
  html() {
    const out: string[] = [];
    this.write(this.rendered, undefined, out);
    return out.join("");
  }
  private write(
    node: LiveRendered,
    templates: LiveRendered | undefined,
    out: string[],
  ) {
    if (node.k) {
      const entryTemplates = templates ?? node.p;
      node.s = typeof node.s === "number" ? templates![node.s] : node.s;
      delete node.p;
      for (let i = 0; i < node.k.kc; i++) {
        this.writeParts(node.k[i], node.s, entryTemplates, out);
      }
      return;
    }
    if (node.p) {
      templates = node.p;
      delete node.p;
    }
    node.s = typeof node.s === "number" ? templates![node.s] : node.s;
    this.writeParts(node, node.s, templates, out);
  }
  private writeParts(
    node: LiveRendered,
    statics: string[],
    templates: LiveRendered | undefined,
    out: string[],
  ) {
    statics.forEach((text, i) => {
      out.push(text);
      if (i === statics.length - 1) return;
      const part = node[i];
      if (typeof part === "number")
        this.write(this.rendered.c[part], undefined, out);
      else if (isLiveObject(part)) this.write(part, templates, out);
      else out.push(part ?? "");
    });
  }
}
// A LiveView page's HTML after each of its replies: { rendered } for joining
// it, { diff } for an event
export const renderLiveReplies = (
  replies: ({ rendered: LiveRendered } | { diff: LiveRendered })[],
) => {
  const view = new LiveView();
  return replies.map((reply) => {
    view.merge(
      structuredClone("rendered" in reply ? reply.rendered : reply.diff),
    );
    return view.html();
  });
};

// One day's date and a number of days later: "2026-11-28", 1 > "2026-11-29"
const isoDayPlus = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

// The activities in a Holdsport club calendar's months, as the page shows
// them, one month at a time, each with the days around it: an activity in
// each day's cell, its name and teams, and a tooltip with its times
// ("17:00 - 18:00", or "Hele dagen"), place and teams. One that lasts
// several days is in the cell of its first day in each week, spanning the
// rest (data-span). The calendar's colour for an activity is its type's. In
// the shape Holdsport's activities had as JSON: a whole-day activity from
// midnight to the midnight after it, in Danish time
export function parseHoldsportCalendar(pages: string[]) {
  const pieces = new Map<
    string,
    { day: string; span: number; $: cheerio.Cheerio<AnyNode> }[]
  >();
  for (const page of pages) {
    const $ = cheerio.load(page);
    $(".fc-daygrid-event[data-event-id]").each((_, el) => {
      const event = $(el);
      const id = event.attr("data-event-id")!;
      const day = event.closest("td[data-date]").attr("data-date");
      if (!day) return;
      pieces.set(id, [
        ...(pieces.get(id) ?? []),
        { day, span: Number(event.attr("data-span") ?? 1), $: event },
      ]);
    });
  }
  return [...pieces].map(([id, seen]) => {
    // Its first and last days, or as far as the months asked for show. A
    // month can show the same piece as the month before
    seen.sort((a, b) => a.day.localeCompare(b.day));
    const first = seen[0];
    const last = seen.at(-1)!;
    const lastDay = isoDayPlus(last.day, last.span - 1);
    const event = first.$;
    const clock = event
      .find(".activity_tooltip_subinfo")
      .has(".fa-clock")
      .text()
      .replace(/\s+/g, " ")
      .trim();
    const [from, to] = clock.match(/\d\d:\d\d/g) ?? [];
    const allDay = !from;
    const color = holdsportColor(
      event.attr("style")?.match(/--event-bg:\s*([^;]+)/)?.[1] ?? "",
    );
    return {
      id: Number(id),
      start: danishTime(`${first.day} ${allDay ? "00:00" : from}`),
      end: allDay
        ? danishTime(`${isoDayPlus(lastDay, 1)} 00:00`)
        : to
          ? danishTime(`${lastDay} ${to}`)
          : null,
      allDay,
      // Holdsport's own types by their colour, and 0 for a club's own
      event_type: holdsportTypesByColor[color] ?? 0,
      color,
      title: cheerio.load("").html(event.find(".inner_event_wrapper")).trim(),
      tooltip: cheerio
        .load("")
        .html(event.find(".activity_tooltip_wrapper"))
        .trim(),
    };
  });
}

// A Holdsport calendar's activities as events: named by the first line of
// their name and time ("17:00 Juleafslutning"), described by their tooltip,
// placed by its line with a pin. A whole-day one ends at the end of its last
// day. Times kept as JSON (an earlier build's copy) are strings
export const parseHoldsportEvents = <
  T extends {
    title: string;
    tooltip: string;
    start: Date | string;
    end: Date | string | null;
    allDay: boolean;
  },
>(
  activities: T[],
) =>
  activities.map((activity) => {
    const title = cheerio.load(activity.title);
    const tooltip = cheerio.load(activity.tooltip);
    const words = (text: string) => text.replace(/\s+/g, " ").trim();
    const start = new Date(activity.start);
    return {
      ...activity,
      title: words(
        title(".inner_event_wrapper > div")
          .eq(0)
          .text()
          .replace(title(".event_time").text(), ""),
      ),
      description: words(tooltip.text()),
      start,
      end: activity.end
        ? activity.allDay
          ? allDayEnd(start, new Date(activity.end))
          : new Date(activity.end)
        : null,
      location: words(
        tooltip(".activity_tooltip_subinfo").has(".fa-location-pin").text(),
      ),
    };
  });

// The names under a tooltip's instructor and coach labels, one a line:
// "Instruktør:" > "Mathias", "Hjælpetræner:" > "Nicklas", but not a team
// without any: "Ukendt"
const mentoclubInstructors = (tip: string) => {
  const $ = cheerio.load(tip);
  return $(".font-weight-600")
    .toArray()
    .filter((label) => /instrukt|træner/i.test($(label).text()))
    .map((label) =>
      $(label)
        .nextUntil(".font-weight-600")
        .toArray()
        .map((name) => $(name).text().trim()),
    )
    .flat()
    .flatMap(splitInstructors)
    .filter(
      (name, i, names) => names.indexOf(name) === i && !/^ukendt$/i.test(name),
    );
};

// A time in Danish time, as calendars give it: "2026-12-02 17:00:00",
// "2026-12-01T18:30". Not new Date(), which takes it in the server's time
// zone: UTC on Vercel
export const danishTime = (time: string) => {
  const [y, mo, d, h, mi] = time.split(/\D+/).map(Number);
  return danishDate(y, mo - 1, d, h, mi);
};

// A day and time in Danish time, whatever the server's time zone
const danishDate = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
) => new Date(+new TZDate(year, month, day, hour, minute, "Europe/Copenhagen"));

// The end of a day in Danish time, which an event of whole days lasts to
const danishDayEnd = (year: number, month: number, day: number) =>
  new Date(+new TZDate(year, month, day, 23, 59, 59, 999, "Europe/Copenhagen"));

// A calendar's session of the team it's named for, in Danish time
const teamSession = (session: {
  title: string;
  start: string;
  end: string;
}): Session => ({
  className: session.title.trim(),
  teams: [session.title.trim()],
  start: danishTime(session.start),
  end: danishTime(session.end),
});

// Weekly classes from a Klubmodul site's calendar (/cms/include/api/
// calendarj.aspx), for clubs that keep their trainings there rather than in
// a team plan: "Børnetræning - Øvede" Thursdays 17-18. Not all-day events or
// days the club is closed
export function parseKlubmodulCalendar(
  events: {
    title: string;
    start: string;
    end: string;
    allDay?: boolean;
    isClosingDay?: boolean;
  }[],
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const sessions = events
    .filter((event) => !event.allDay && !event.isClosingDay)
    .map(teamSession);
  return parseRecurringSessions(sessions, now, options);
}

// Weekly classes from mento.club's trainings (/cms/gettrainings): each team's
// sessions, named by the team, in local time: "2026-12-02 17:00:00". Events
// have no team (-1), and cancelled sessions are marked as holidays
// ("fc-vacation"), struck out in the calendar. The tooltip names the
// instructors under labels: "Instruktør:" > "Mathias", "Hjælpetræner:" >
// "Nicklas"
export function parseMentoclubTrainings(
  trainings: {
    title: string;
    start: string;
    end: string;
    teamid: number;
    classNames?: string;
    tip?: string;
  }[],
  now: Date,
  options: ParseClassesOptions = {},
): ParsedClass[] {
  const vacation = (training: (typeof trainings)[number]) =>
    !!training.classNames?.split(" ").includes("fc-vacation");
  const sessions = trainings
    .filter((training) => training.teamid !== -1 && !vacation(training))
    .map((training) => ({
      ...teamSession(training),
      instructors: mentoclubInstructors(training.tip ?? ""),
    }));
  // Most clubs' mento.club calendars go on through the holidays, missing
  // only the public ones. A club's says when it's closed if it marks its
  // holidays: "Mellemholdet (ferie)"
  return parseRecurringSessions(
    sessions,
    now,
    options,
    trainings.some(vacation),
  );
}

const danishMonths = "jan feb mar apr maj jun jul aug sep okt nov dec".split(
  " ",
);
// A day, its month unless a later day gives it, and what joins it to the next:
// "14. -", "16. august", "13. &", "7. jan."
const danishDayRE = new RegExp(
  `(\\d{1,2})\\.\\s*(?:(${danishMonths.join("|")})[a-zæøå]*\\.?)?\\s*([-–])?`,
  "gi",
);

interface DayOfYear {
  day: number;
  month: number;
}

// The runs of days in a date without a year: "14. - 16. august" is one,
// "13. & 15. oktober" two of a day each
function parseDanishDays(text: string) {
  const runs: { from: DayOfYear; to: DayOfYear }[] = [];
  let month = -1;
  // From the last, as a day without a month has the next one's
  for (const [, day, name, dash] of [...text.matchAll(danishDayRE)].reverse()) {
    if (name) month = danishMonths.indexOf(name.toLowerCase());
    if (month === -1) continue;
    const date = { day: Number(day), month };
    if (dash && runs.length) runs[0].from = date;
    else runs.unshift({ from: date, to: date });
  }
  return runs;
}

// The year that puts a day nearest another date
const nearestYear = ({ day, month }: DayOfYear, date: Date) => {
  const distance = (year: number) =>
    Math.abs(Date.UTC(year, month, day) - +date);
  const year = date.getUTCFullYear();
  return [year - 1, year, year + 1].reduce((a, b) =>
    distance(b) < distance(a) ? b : a,
  );
};

// The months as titles write them: "jan.", "januar", "sept.", "September"
const titleMonths = [
  "jan(?:uar)?",
  "feb(?:ruar)?",
  "mar(?:ts)?",
  "apr(?:il)?",
  "maj",
  "juni?",
  "juli?",
  "aug(?:ust)?",
  "sep(?:t(?:ember)?)?",
  "okt(?:ober)?",
  "nov(?:ember)?",
  "dec(?:ember)?",
];
const titleMonth = `(?:${titleMonths.join("|")})\\.?(?!\\p{L})`;
const titleWeekday = "(?:man|tirs|ons|tors|fre|lør|søn)(?:dag(?:en)?)?\\.?";
const titleWeekdays = `${titleWeekday}(?:\\s*[-/]\\s*${titleWeekday})?\\s+`;
const titleDayPrefix = `(?:${titleWeekdays})?(?:(?:d\\.|den)\\s*)?`;
// "-24", "-2019", " 2019", and " 201" at the end of a title cut short
const titleYear =
  "\\s*-\\s*(?<shortYear>\\d{2})(?!\\d)" +
  "|\\s*-?\\s*(?<year>\\d{4})(?!\\d)" +
  "|\\s+(?<cutYear>\\d{3})$";
// "kl. 18-20.", "kl 10", " 17:15-18:30"
const titleClock = "\\d{1,2}(?:[.:]\\d{2})?";
const titleTime =
  `,?\\s*kl\\.?\\s*${titleClock}(?:\\s*-\\s*${titleClock})?\\.?` +
  "|\\s+\\d{1,2}[.:]\\d{2}\\s*-\\s*\\d{1,2}[.:]\\d{2}";
// A date in a title, with what it says of the date: "Uge 7 - søndag 15/2",
// "Lørdag-søndag d. 6 - 7 juni", "fre. 30. jan. 2026 kl. 18-20.", "27/6 -
// 1/7-24", "onsdag 27/5 17:15-18:30", "d. 8. april 201" where the title is
// cut short
const titleDateRE = new RegExp(
  "(?<![\\p{L}\\p{N}]|\\p{N}\\.?\\s*[-/]\\s*)(?:uge\\s+\\d{1,2}\\s*-\\s*)?" +
    titleDayPrefix +
    "(?<days>" +
    // The first day of several
    `(?:\\d{1,2}(?:/\\d{1,2})?\\.?\\s*(?:-|og)\\s*${titleDayPrefix})?` +
    `(?:\\d{1,2}(?:\\s*\\.\\s*|\\s+)${titleMonth}|\\d{1,2}/\\d{1,2}(?!\\d))` +
    ")" +
    `(?:${titleYear})?` +
    `(?:${titleTime})?`,
  "giu",
);
const titleDayRE = new RegExp(
  `(\\d{1,2})(?:/(\\d{1,2}))?\\.?\\s*(${titleMonth})?`,
  "giu",
);

// A date on a schedule's line of a break, with its year if it says one:
// "17/12-26", "6/1-2027", "11/8 2026", "15.", "4. januar 2027", "11 JANUAR
// 2027". Not a week, "uge 42.", nor a holiday's day, "2. påskedag"
const breakDayRE = new RegExp(
  `(?<![\\p{L}\\p{N}/.]|uge\\s)(\\d{1,2})(?:/(\\d{1,2})|(?:\\.(?!\\d|\\s*(?:påske|pinse|jule)dag)|(?=\\s+${titleMonth}))(?:\\s*(${titleMonth}))?)(?:-(\\d{4}|\\d{2})(?![\\d/])|\\s+(\\d{4})(?!\\d))?`,
  "giu",
);
// A line saying when training starts again, after a break: "Træningen
// starter igen mandag den 4. januar 2027", "Opstart i 2027 mandag d. 4.
// Januar", "TRÆNINGSTIDERNE FRA DEN 6/1-2027 TIL DEN 24/6-2027", "Første
// træning efter ferie: MANDAG d. 11 JANUAR 2027". Not a team's start:
// "Opstart/første træning for Mini karate, børn/unge"
const resumesOn = (line: string) =>
  /træning(?:en)?\s+starter|første\s+træning\s+efter|starter\s+træningen|(?<!\p{L})(?:trænings|sæson)?opstart(?!\p{L})|sæsonstart|træningstider(?:ne)?\s+fra/iu.test(
    line,
  ) &&
  !/børn|junior|mini|ungdom|voksne|begynder|hold(?:et|ene)?(?!\p{L})/iu.test(
    line,
  );
// A line's sentences, as a page can give a break and when training starts
// again on one: "Sommerferie (uge 27–32): 5. juli–15. august. Træningen
// starter igen mandag den 16. august." Not at a day's dot: "d. 4. Januar"
const sentencesOf = (line: string) =>
  line.split(/(?<=\p{L}{2}[.!?])\s+(?=\p{Lu})/u);
// The weeks a line of a break gives: "Uge 7", "Uge 27–32", "uge 52-53"
const breakWeeksRE = /\buger?\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\b/iu;

// The break a schedule's line gives, as the days it says or Denmark's week
// numbers: "JULEFERIE FRA 17/12-26 – 6/1-27", "Uge 27–32 (sommerferie)",
// "Lukket frem til den 4. januar 2027", "Vi holder lukket onsdag d. 23.
// december og resten af året". A day without its year is in the year
// nearest now. A line with more than two days gives none
function breakOnLine(
  line: string,
  now: Date,
  listed = false,
): Break | undefined {
  const resumes = !isBreak(line) && resumesOn(line);
  // A listed day, not a line about training: "Normal træning i uge 26"
  const listedDay = listed && !/træning|hold/iu.test(line);
  if (line.length > 160 || (!isBreak(line) && !resumes && !listedDay)) return;
  const day = (y: number, m: number, d: number) =>
    new TZDate(y, m, d, "Europe/Copenhagen");
  // From the last, as a day without a month has the next one's
  let month = -1;
  let year: number | undefined;
  const days = [...line.matchAll(breakDayRE)]
    .reverse()
    .map(([, dayOfMonth, monthNumber, monthName, shortYear, longYear]) => {
      if (monthNumber || monthName) {
        month = monthNumber
          ? Number(monthNumber) - 1
          : titleMonths.findIndex((name) =>
              new RegExp(`^(?:${name})\\.?$`, "iu").test(monthName),
            );
        year = shortYear
          ? Number(shortYear) + (shortYear.length === 2 ? 2000 : 0)
          : longYear
            ? Number(longYear)
            : undefined;
      }
      return {
        day: Number(dayOfMonth),
        month,
        year,
        borrowed: !monthNumber && !monthName,
      };
    })
    .reverse()
    .filter(({ day: d, month: m }) => m >= 0 && m <= 11 && d >= 1 && d <= 31);
  if (days.length > 2) return;
  // A first day after the last is in the month before: "Påskeferie 28. - 6.
  // April"
  if (days[1] && days[0].borrowed && days[0].day > days[1].day) {
    days[0].month = (days[0].month + 11) % 12;
    if (days[0].month === 11 && days[0].year) days[0].year--;
  }
  // A year the line names before its days is theirs: "Opstart i 2023 er d. 4.
  // januar"
  const named = /(?<!\d)(20\d{2})(?!\d)/.exec(
    line.slice(0, line.search(breakDayRE)),
  )?.[1];
  const [first, last] = days.map(({ day: d, month: m, year: y }) =>
    day(
      y ?? (named ? Number(named) : nearestYear({ day: d, month: m }, now)),
      m,
      d,
    ),
  );
  // A break that says only its end began three weeks before, as most
  // holidays do: "Lukket frem til den 4. januar 2027". As does one that
  // training starts again after, on its first day
  if (first && resumes) return { start: addWeeks(first, -3), end: first };
  if (first && !last && /\b(?:frem\s+)?til\b/iu.test(line)) {
    return { start: addWeeks(first, -3), end: first };
  }
  if (first && !last && /resten af året/iu.test(line)) {
    return { start: first, end: day(first.getFullYear() + 1, 0, 1) };
  }
  if (first && last) {
    // A break over New Year ends in the year after: "17/12 - 6/1"
    const end =
      last < first && !days[1].year
        ? day(last.getFullYear() + 1, last.getMonth(), last.getDate())
        : last;
    return { start: first, end: addDays(end, 1) };
  }
  if (first) return { start: first, end: addDays(first, 1) };
  const weeks = breakWeeksRE.exec(line);
  if (!weeks) return;
  const from = Number(weeks[1]);
  const to = Number(weeks[2] ?? weeks[1]);
  // The next of those weeks that is not over yet
  const monday = (isoYear: number, week: number) =>
    startOfISOWeek(setISOWeek(day(isoYear, 0, 4), week));
  const thisYear = new TZDate(now, "Europe/Copenhagen").getFullYear();
  for (const isoYear of [thisYear - 1, thisYear, thisYear + 1]) {
    const start = monday(isoYear, from);
    const end = addWeeks(monday(isoYear + (to < from ? 1 : 0), to), 1);
    if (end > now) return { start, end };
  }
}

// A day's date in Copenhagen, as a UTC midnight to count days with
const copenhagenDay = (date: Date) => {
  const day = new TZDate(date, "Europe/Copenhagen");
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
};

// A title without the dates it gives of its event, which the list shows by
// it already: BS Karate's "Lørdag 9/5: EM i Grækenland", DKU's "DKU Kumite
// samling fre. 30. jan. 2026 kl. 18-20.". Only dates within a day of the
// event's go. Others show the title or the calendar is wrong, like BS
// Karate's "Lørdag d. 9. maj: Roskilde Cup" on the 5th of February, so they
// stay for the reader to see
export const withoutOwnDate = (title: string, start: Date, end?: Date) => {
  const day = 24 * 60 * 60 * 1000;
  const first = copenhagenDay(start) - day;
  const last = copenhagenDay(end ?? start) + day;
  const startYear = new TZDate(start, "Europe/Copenhagen").getFullYear();
  const withoutDates = title.replace(
    titleDateRE,
    (match, ...args: unknown[]) => {
      const groups = args.at(-1) as Record<string, string | undefined>;
      const year = groups.year
        ? Number(groups.year)
        : groups.shortYear
          ? 2000 + Number(groups.shortYear)
          : undefined;
      if (year !== undefined && year !== startYear) return match;
      if (groups.cutYear && !String(startYear).startsWith(groups.cutYear)) {
        return match;
      }
      // From the last, as a day without a month has the next one's
      let month = -1;
      const days = [...groups.days!.matchAll(titleDayRE)]
        .reverse()
        .map(([, dayOfMonth, monthNumber, monthName]) => {
          if (monthNumber) month = Number(monthNumber) - 1;
          else if (monthName) {
            month = titleMonths.findIndex((name) =>
              new RegExp(`^(?:${name})\\.?$`, "iu").test(monthName),
            );
          }
          return { day: Number(dayOfMonth), month };
        });
      const isOwnDay = ({ day: dayOfMonth, month }: DayOfYear) => {
        if (month < 0 || month > 11 || dayOfMonth < 1 || dayOfMonth > 31) {
          return false;
        }
        const date = Date.UTC(
          year ?? nearestYear({ day: dayOfMonth, month }, start),
          month,
          dayOfMonth,
        );
        return first <= date && date <= last;
      };
      return days.every(isOwnDay) ? " " : match;
    },
  );
  const tidied = withoutDates
    .replace(/\s+/g, " ")
    .replace(/^[\s:,\-–/]+|[\s:,\-–/]+$/g, "")
    .replace(/\s+([:,])/g, "$1");
  return tidied || title;
};

// Events from a page's tables of them, with a "Dato" and an "Aktivitet"
// column, and maybe a "Sted": "14. - 16. august", "Seminar med Takagi sensei,
// 7. dan", "Silkeborg". The dates have no year, but are listed in order, so
// each is in the year nearest the one before it, and the list as a whole in
// the years nearest now: from August to May, it's this season's until it's
// closer to the next
export function parseEventsTable(html: string, now: Date) {
  const $ = cheerio.load(html);
  return $("table")
    .toArray()
    .map((table) => {
      const headings = $(table)
        .find("tr")
        .first()
        .children()
        .toArray()
        .map((cell) => $(cell).text().trim().toLowerCase());
      const dateColumn = headings.indexOf("dato");
      const titleColumn = headings.indexOf("aktivitet");
      const locationColumn = headings.indexOf("sted");
      if (dateColumn === -1 || titleColumn === -1) return [];

      let previous = now;
      const events = $(table)
        .find("tr")
        .slice(1)
        .toArray()
        .map((row) => {
          const cells = $(row).children().toArray();
          const textOf = (column: number) =>
            $(cells[column]).text().replace(/\s+/g, " ").trim();
          return parseDanishDays(textOf(dateColumn)).map(({ from, to }) => {
            const year = nearestYear(from, previous);
            previous = new Date(Date.UTC(year, from.month, from.day));
            const isOverNewYear =
              to.month < from.month ||
              (to.month === from.month && to.day < from.day);
            return {
              title: textOf(titleColumn),
              location: textOf(locationColumn),
              url: $(cells[titleColumn]).find("a").attr("href"),
              from: { ...from, year },
              to: { ...to, year: isOverNewYear ? year + 1 : year },
            };
          });
        })
        .flat();

      // How far now is from the list's dates, moved by some years
      const distance = (years: number) => {
        const first = Math.min(
          ...events.map(({ from }) =>
            Date.UTC(from.year + years, from.month, from.day),
          ),
        );
        const last = Math.max(
          ...events.map(({ to }) =>
            Date.UTC(to.year + years, to.month, to.day + 1),
          ),
        );
        return Math.max(first - +now, +now - last, 0);
      };
      const years = [0, -1, 1].reduce((a, b) =>
        distance(b) < distance(a) ? b : a,
      );

      return events.map(({ from, to, ...event }) => {
        return {
          ...event,
          id: `${from.year + years}-${from.month + 1}-${from.day}-${event.title}`,
          start: danishDate(from.year + years, from.month, from.day),
          end: danishDayEnd(to.year + years, to.month, to.day),
        };
      });
    })
    .flat();
}

// A date of one or more days: "26.-28. juni", "30. juni - 4. juli", "8. - 18.
// marts", "11.- 12.april"
const listDate = `((?:\\d{1,2}\\.\\s*(?:(?:${danishMonths.join("|")})[a-zæøå]*\\.?\\s*)?[-–]?\\s*)*\\d{1,2}\\.\\s*(?:${danishMonths.join("|")})[a-zæøå]*\\.?)`;
// A line's date and title: "26.-28. juni - Sommertræning", "30. juni - 4. juli
// - JKS dk East Coast sommerlejr", "8. - 18. marts Træning med Sensei
// Watanabe". The date ends at a month, so a title that starts with a number
// keeps it: "7. marts - 8. Shobu Ippon Tournament". Or after a colon: "5.
// Januar: Træning starter"
// …after its weekday, "Lørdag d. 16. januar - Graduering", and with its
// time before the title: "6. marts kl. 10-14 Stævne"
const listDateLead = `(?:(?:man|tirs|ons|tors|fre|lør|søn)dag\\s+)?(?:den\\s+|d\\.\\s*)?`;
const listDateTime = `(?:\\s+kl\\.?\\s*\\d{1,2}(?:[.:]\\d{2})?(?:\\s*[-–]\\s*\\d{1,2}(?:[.:]\\d{2})?)?)?`;
const datedLineRE = new RegExp(
  // …though a year isn't a title: "d. 15. JANUAR 2027". After a weekday,
  // only a title set off by a dash or colon is one, not a description:
  // "lørdag 8.august allerede fra kl. 15"
  `^(?!(?:(?:man|tirs|ons|tors|fre|lør|søn)dag|den|d\\.)\\s[^-–:]*$)${listDateLead}${listDate}${listDateTime}(?:\\s*[-–:]\\s*|\\s+)(?!20\\d\\d$)(.+)$`,
  "i",
);
// A title and then its date and year: "BS Cup 3. april 2027", "Sommerlejr
// 18.-20. September 2026"
const titleDatedLineRE = new RegExp(
  `^(.+?)\\s+${listDate}\\s+(20\\d\\d)$`,
  "i",
);
// A date on a line of its own, maybe with its year and time: "31. oktober",
// "21. februar 2026 (kl. 11.00-15.30)", "28. november 2026 kl. 16.00"
const dateOnlyRE = new RegExp(
  `^${listDate}(?:\\s+(20\\d\\d))?(?:\\s+kl\\.?\\s*[\\d.:]+(?:\\s*[-–]\\s*[\\d.:]+)?|\\s*\\([^)]*\\))?$`,
  "i",
);
// A date in numbers starting a line, maybe after its weekday and maybe
// without its year: "Lørdag den 5/9-2026 fra 10-17", "Den 3/10 kl 9-12"
const numericDateRE =
  /^((?:(?:man|tirs|ons|tors|fre|lør|søn)dag\s+)?(?:den\s+|d\.\s*)?)(\d{1,2})\/(\d{1,2})(?:[-/](20\d\d))?\b/i;

// A page's text in lines, a line for each of the given blocks and line breaks,
// without its scripts and styles
const pageLines = (html: string, blocks: string) => {
  const $ = cheerio.load(html);
  $("script, style").remove();
  $("br").replaceWith("\n");
  $(blocks).after("\n");
  return $.root()
    .text()
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim());
};

// Events from a page that lists them under the years they're in: a line of
// only "2027", then lines of a date without a year and a title, as
// Hørsholm's calendar has them. Other lines, like the months' headings, are
// left out. An event takes its whole days in Danish time. Without a year
// above them, the lines are in the year their titles name, if they all name
// the same: "2. Juli: Sommerlejr 2026", as DAO's calendar has it
export function parseYearListEvents(html: string) {
  const lines = pageLines(html, "p, h1, h2, h3, h4, h5, h6, li, div");
  const named = new Set(
    lines
      .filter((line) => !dateOnlyRE.test(line))
      .map((line) => line.match(datedLineRE)?.[2])
      .filter((title) => title !== undefined)
      .map((title) => title.match(/\b20\d\d\b/)?.[0])
      .filter((year) => year !== undefined),
  );
  let heading =
    named.size === 1 && !lines.some((line) => /^20\d\d$/.test(line))
      ? Number([...named][0])
      : undefined;
  const endOf = (year: number, from: DayOfYear, to: DayOfYear) =>
    danishDayEnd(
      // Over new year: "28. december - 2. januar"
      to.month < from.month || (to.month === from.month && to.day < from.day)
        ? year + 1
        : year,
      to.month,
      to.day,
    );
  const events: {
    id: string;
    title: string;
    start: Date;
    end: Date;
    location?: string;
  }[] = [];
  // A day's event starts and ends at the time on its line, "6. marts kl.
  // 10-14 Stævne", "Landsholdstræning kl. 12.00 - 15.30", "28. november
  // 2026 kl. 16.00", or from and to: "Lørdag den 5/9-2026 fra 10-17", though
  // not ages: "fra 6-9 år", or hours and minutes alone: "Dan kollegie 10.30 -
  // 14.00 i Saiko, Odense". The time then leaves its title. Events of
  // several days take their whole days
  const dayTimeRE =
    /\s*\(?\b(?:kl\.?\s*(\d{1,2})(?:[.:](\d{2}))?(?:\s*[-–]\s*(\d{1,2})(?:[.:](\d{2}))?)?|fra\s+(?:kl\.?\s*)?(\d{1,2})(?:[.:](\d{2}))?\s*[-–]\s*(\d{1,2})(?:[.:](\d{2}))?(?![\d.:]|\s*år)|(?<![\d.:])(\d{1,2})[.:](\d{2})\s*[-–]\s*(\d{1,2})[.:](\d{2})(?![\d.:]))\)?/i;
  const dayEvents = (
    year: number,
    date: string,
    title: string,
    location?: string,
    line?: string,
  ) =>
    parseDanishDays(date).map(({ from, to }) => {
      // …on the date's line, or else in the title above it
      const sameDay = from.month === to.month && from.day === to.day;
      const time = sameDay
        ? (dayTimeRE.exec(line ?? title) ??
          (line !== undefined ? dayTimeRE.exec(title) : null))
        : null;
      const [startHour, startMinute = "0", endHour, endMinute = "0"] =
        [1, 5, 9]
          .map((group) => time?.slice(group, group + 4) ?? [])
          .find(([hour]) => hour !== undefined) ?? [];
      const at = (hour?: string, minute?: string) =>
        hour !== undefined && +hour <= 23 && +minute! <= 59
          ? danishDate(year, from.month, from.day, +hour, +minute!)
          : undefined;
      const start = at(startHour, startMinute);
      const end = start && at(endHour, endMinute);
      // What follows a title's time is its place, after "i", a comma or a
      // name: "Dan kollegie 10.30 - 14.00 i Saiko, Odense", "Dan kollegie
      // 11.30 - 15.00 AKD, Skovensvej 10, Allerød"
      const after =
        start && time!.input === title
          ? title.slice(time!.index + time![0].length)
          : "";
      const place = /^(?:\s*,|\s+i\s|\s+\p{Lu})/u.test(after)
        ? after.replace(/^\s*,?\s*(?:i\s+)?/, "")
        : undefined;
      const named = start
        ? (place
            ? title.slice(0, time!.index)
            : title.replace(dayTimeRE, "")
          ).trim() || title
        : title;
      const where = location ?? place;
      return {
        id: `${year}-${from.month + 1}-${from.day}-${named}`,
        title: named,
        start: start ?? danishDate(year, from.month, from.day),
        end: end && end > start! ? end : endOf(year, from, to),
        ...(where && { location: where }),
      };
    });
  const isDate = (line?: string) =>
    !!line &&
    (/^20\d\d$/.test(line) || dateOnlyRE.test(line) || datedLineRE.test(line));
  // The last line's event, if of one day, for a line of its days right under
  let oneDay: { event: (typeof events)[number]; from: DayOfYear } | undefined;
  const filled = lines.filter(Boolean);
  // Whether the line under a date with its year can be its place: "JKS Summer
  // camp" > "02. juli - 05. juli 2026" > "Nyborg". Not a heading under it:
  // "JKS Asai Cup" > "7. November 2026" > "Klubben er lukket!" >
  // "Vinterferie", nor a note: "Program følger"
  const canBePlace = (index: number) =>
    !isDate(filled[index + 1]) &&
    !isDate(filled[index + 2]) &&
    // Nor a note: "TILLYKKE til jer - FLOT GÅET" under a grading
    !/[!:?]$|\b(?:følger|tilgår|kommer|tillykke)\b/i.test(
      filled[index + 1] ?? "",
    );
  // …and only in a list where most dates have a place under them, not the
  // last of one: "Dommerkursus 2027" > "16. oktober 2027" > "SKIF Danmark"
  const cards = filled
    .map((line, index) => ({ index, own: line.match(dateOnlyRE)?.[2] }))
    .filter(({ own }) => own !== undefined);
  const placesUnder =
    cards.filter(({ index }) => canBePlace(index)).length * 2 > cards.length;
  // The year of the last numbered date, for one without
  let numericYear: number | undefined;
  for (const [index, line] of filled.entries()) {
    if (/^20\d\d$/.test(line)) heading = Number(line);
    // A card's date in numbers under its title: "Liv i Lyngby" > "Lørdag den
    // 5/9-2026 fra 10-17", as Lyngby Karate Klub has them
    const numeric = line.match(numericDateRE);
    if (numeric) {
      oneDay = undefined;
      const [, lead, day, month, ownYear] = numeric;
      if (ownYear) numericYear = Number(ownYear);
      // …without its year only after its weekday or "den", not a holiday
      // list's "09/02 2026 - 15/02 2026" or a gallery's "1/6"
      if (!ownYear && !lead) continue;
      const before = filled[index - 1];
      if (
        numericYear !== undefined &&
        +month >= 1 &&
        +month <= 12 &&
        before &&
        !isDate(before) &&
        !numericDateRE.test(before)
      ) {
        events.push(
          ...dayEvents(
            numericYear,
            `${+day}. ${danishMonths[+month - 1]}`,
            before,
            undefined,
            line,
          ),
        );
      }
      continue;
    }
    const only = line.match(dateOnlyRE);
    if (only) {
      oneDay = undefined;
      const [, date, ownYear] = only;
      const year = ownYear ? Number(ownYear) : heading;
      const [before, next] = [filled[index - 1], filled[index + 1]];
      // With its year, the date comes after its title and may have its place
      // under it: "JKS Summer camp" > "02. juli - 05. juli 2026" > "Nyborg",
      // or above it: "JKS National Dan graduering" > "Honbu Dojo, Struer" >
      // "28. november 2026 kl. 16.00"
      const placeAbove =
        !!ownYear &&
        /,\s*\p{Lu}/u.test(before ?? "") &&
        !isDate(filled[index - 2]);
      const placeUnder =
        !!ownYear && !placeAbove && placesUnder && canBePlace(index);
      // Without, under its year, the title comes after it: "2026" > "31.
      // oktober" > "Shotokan Cup"
      // A title's second line goes on from the first: "JKS Åben Kata
      // weekend" > "m. Sensei Arimoto 5.Dan JKS" > "11.- 12.april 2026"
      const title = ownYear
        ? placeAbove
          ? filled[index - 2]
          : /^(?:m\.|med\s|\p{Ll})/u.test(before ?? "") &&
              !isDate(filled[index - 2])
            ? `${filled[index - 2]} ${before}`
            : before
        : next;
      if (year !== undefined && title && !isDate(title)) {
        events.push(
          ...dayEvents(
            year,
            date,
            title,
            placeAbove ? before : placeUnder ? next : undefined,
            line,
          ),
        );
      }
      continue;
    }
    const titled = line.match(titleDatedLineRE);
    // …but not a page's own date: "Publiceret: 25. januar 2025", a link
    // to sign up: "Tilmelding til Dangraduering d. 24. januar 2027", or a
    // date for the line above: "HUSK KONTINGENT FØR" > "d. 15. JANUAR 2027"
    if (
      titled &&
      !datedLineRE.test(line) &&
      !/:$|(?:^|\s)(?:d\.|den)$|^(?:publiceret|opdateret|oprettet|skrevet|sidst)\b/i.test(
        titled[1],
      )
    ) {
      oneDay = undefined;
      const [, title, date, year] = titled;
      events.push(...dayEvents(Number(year), date, title));
      continue;
    }
    const match = line.match(datedLineRE);
    if (heading === undefined || !match) {
      oneDay = undefined;
      continue;
    }
    const year = heading;
    const [, date, title] = match;
    const days = parseDanishDays(date);
    // A day's event with its days and place under it: "25. April Asian
    // Championships" > "25. - 26. April Tashkent, Uzbekistan"
    const [first] = days;
    if (
      oneDay &&
      days.length === 1 &&
      first.from.month === oneDay.from.month &&
      first.from.day === oneDay.from.day &&
      (first.to.month !== first.from.month || first.to.day !== first.from.day)
    ) {
      oneDay.event.end = endOf(year, first.from, first.to);
      oneDay.event.location = title.replace(/^[\s,]+/, "");
      oneDay = undefined;
      continue;
    }
    const added = dayEvents(year, date, title, undefined, line);
    events.push(...added);
    oneDay =
      days.length === 1 &&
      first.from.month === first.to.month &&
      first.from.day === first.to.day
        ? { event: added[0], from: first.from }
        : undefined;
  }
  return events;
}

// Events from a page that lists them by numbered dates, as Shin Go Ryu's
// calendar does: "16-12-2025 Graduering Minnihold". A title may go on over
// the next lines, short ones up to the next date or year: "28-11-2026 Sort-
// og" > "brunbæltegraduering kl" > "13,00". An event lasts until the end of
// its day in Danish time, from its start time if it gives one
export function parseDatedListEvents(html: string) {
  const entries: { date: [number, number, number]; lines: string[] }[] = [];
  let current: (typeof entries)[number] | undefined;
  for (const line of pageLines(
    html,
    "p, h1, h2, h3, h4, h5, h6, li, div, td",
  ).filter(Boolean)) {
    // …or with dots or slashes, after a weekday: "16.01.2027 Graduering",
    // "Lørdag 06/03/2027 - Klubmesterskab", "24/4-2027: Forårslejr"
    const dated =
      /^(?:(?:man|tirs|ons|tors|fre|lør|søn)dag\s+(?:den\s+|d\.\s*)?)?(\d{1,2})[-./](\d{1,2})[-./](20\d\d)\b\s*(?:[-–:]\s*)?(.*)$/i.exec(
        line,
      );
    // A date that can't be one ends the entry above all the same
    if (dated && (+dated[2] < 1 || +dated[2] > 12 || +dated[1] > 31)) {
      current = undefined;
    } else if (dated) {
      const [, day, month, year, title] = dated;
      current = { date: [+year, +month - 1, +day], lines: [title] };
      entries.push(current);
    } else if (
      current &&
      !/^20\d\d$/.test(line) &&
      line.length <= 60 &&
      current.lines.length < 4
    ) {
      current.lines.push(line);
    } else {
      current = undefined;
    }
  }
  return entries
    .map(({ date: [year, month, day], lines }) => ({
      year,
      month,
      day,
      text: lines.filter(Boolean).join(" "),
    }))
    .map(({ text, ...date }) => {
      // The time it starts, which leaves its title: "Minigraduering kl 17",
      // "brunbæltegraduering kl 13,00"
      const [time, hour, minute = "0"] =
        /\s+kl\.?\s*(\d{1,2})(?:[.,:](\d{2}))?$/i.exec(text) ?? [];
      return {
        ...date,
        title: (time ? text.slice(0, -time.length) : text).trim(),
        startsAt:
          hour !== undefined && +hour <= 23 && +minute <= 59
            ? ([+hour, +minute] as const)
            : undefined,
      };
    })
    .filter(({ title }) => title)
    .map(({ year, month, day, title, startsAt: [hour, minute] = [0, 0] }) => ({
      id: `${year}-${month + 1}-${day}-${title}`,
      title,
      start: danishDate(year, month, day, hour, minute),
      end: danishDayEnd(year, month, day),
    }));
}

// Events from a NemTilmeld sign-up site's list, as Esbjerg Karate Klub's:
// each its title, its time in words, "Lørdag d. 24. april 2027 kl. 10:00 til
// 17:30" or "Lørdag d. 26. juni 2027 kl. 10:30 til søndag d. 27. juni 2027
// kl. 16:00", and its place. Memberships and fees for a season or a year are
// on it too, which no event lasts
export function parseNemtilmeldEvents(html: string) {
  const $ = cheerio.load(html);
  const timeRE =
    /(\d{1,2})\.\s*(\p{L}+)\s+(20\d\d)\s+kl\.\s*(\d{1,2}):(\d{2})\s+til\s+(?:\p{L}+\s+d\.\s*(\d{1,2})\.\s*(\p{L}+)\s+(20\d\d)\s+kl\.\s*)?(\d{1,2}):(\d{2})/u;
  const monthOf = (name: string) =>
    danishMonths.indexOf(name.slice(0, 3).toLowerCase());
  return $("article")
    .toArray()
    .map((article) => {
      const link = $(article).find("a[href]").first();
      const title = $(article)
        .find("h3")
        .first()
        .text()
        .replace(/\s+/g, " ")
        .trim();
      const time = timeRE.exec(
        $(article).find(".time .sr-only").first().text().replace(/\s+/g, " "),
      );
      if (!title || !time) return undefined;
      const [, day, month, year, hour, minute, endDay, endMonth, endYear] =
        time;
      const [endHour, endMinute] = time.slice(9, 11);
      const start = danishDate(+year, monthOf(month), +day, +hour, +minute);
      const end = danishDate(
        +(endYear ?? year),
        monthOf(endMonth ?? month),
        +(endDay ?? day),
        +endHour,
        +endMinute,
      );
      const location = $(article)
        .find('[aria-label="Sted"]')
        .first()
        .closest("p")
        .text()
        .replace(/\s+/g, " ")
        .trim();
      return {
        id: link.attr("href") ?? `${start.toISOString()}-${title}`,
        title,
        start,
        end,
        ...(location && { location }),
        ...(link.attr("href") && { url: link.attr("href")! }),
      };
    })
    .filter((event) => event !== undefined)
    .filter(({ start, end }) => +end - +start < 14 * 24 * 60 * 60 * 1000);
}

// A day with its year: "d. 26. jul 2027"
const danishDateRE = new RegExp(
  `(\\d{1,2})\\.\\s*(${danishMonths.join("|")})[a-zæøå]*\\.?\\s+(\\d{4})`,
  "gi",
);

// Events from a Piranya site's calendar page, "/kalender?from=" for all its
// months: a card each, its title linking to the event's page, and its day,
// "søndag d. 13. dec 2026". The cards give no times, so an event takes its
// whole day in Danish time, or its days if a card gives a last one too
export function parsePiranyaEvents(html: string, baseUrl: string) {
  const $ = cheerio.load(html);
  return $(".kalender-single-post-wrapper.event")
    .toArray()
    .map((card) => {
      const link = $(card).find(".kalender-post-title a");
      const days = [
        ...$(card).find(".kalender-post-date").text().matchAll(danishDateRE),
      ].map(
        ([, day, month, year]) =>
          [
            Number(year),
            danishMonths.indexOf(month.toLowerCase()),
            Number(day),
          ] as const,
      );
      if (!days.length) return undefined;
      const [first, last] = [days[0], days.at(-1)!];
      const url = new URL(link.attr("href") ?? "", baseUrl).toString();
      return {
        id: url,
        title: link.text().replace(/\s+/g, " ").trim(),
        url,
        start: danishDate(...first),
        end: danishDayEnd(...last),
      };
    })
    .filter((event) => event !== undefined);
}

// A day with its year and no full stop after the day: "03 apr. 2027"
const viborgDayRE = new RegExp(
  `(\\d{1,2})\\.?\\s+(${danishMonths.join("|")})[a-zæøå]*\\.?\\s+(\\d{4})`,
  "i",
);

// Events from Viborg Kampsport's calendar page, upcoming only: a link each to
// the event's page, with its title as a heading and its day, "03 apr. 2027".
// The list gives no times, so an event takes its whole day in Danish time.
// The page's own iCalendar download needs its Blazor connection
export function parseViborgKampsportEvents(html: string, baseUrl: string) {
  const $ = cheerio.load(html);
  return $("a.subpage-list-link")
    .toArray()
    .map((link) => {
      const day = $(link).find("span").first().text().match(viborgDayRE);
      if (!day) return undefined;
      const [, dayOfMonth, month, year] = day;
      const date = [
        Number(year),
        danishMonths.indexOf(month.toLowerCase()),
        Number(dayOfMonth),
      ] as const;
      const url = new URL($(link).attr("href") ?? "", baseUrl).toString();
      return {
        id: url,
        title: $(link).find("h5").text().replace(/\s+/g, " ").trim(),
        url,
        start: danishDate(...date),
        end: danishDayEnd(...date),
      };
    })
    .filter((event) => event !== undefined);
}

export interface TribeEvent {
  id: number;
  url: string;
  title: string;
  all_day: boolean;
  start_date: string;
  end_date: string;
  venue: { venue?: string; address?: string; city?: string } | [];
}

// Events from a WordPress site's The Events Calendar, as its API
// (/wp-json/tribe/events/v1/events) gives them: past ones too, which its
// iCalendar export leaves out. The times are the club's own: some sites are
// set to "UTC+0" but give Danish times, so utc_start_date can be an hour or
// two off. An all-day event ends at 23:59:59 on its last day. Titles come
// with HTML entities: "Klubfest &#038; Kick it"
export const parseTribeEvents = (events: TribeEvent[]) =>
  events.map((e) => ({
    id: e.id,
    title: cheerio.load(e.title).text(),
    url: e.url,
    start: danishTime(e.start_date),
    end: e.all_day
      ? new Date(
          +endOfDay(danishTime(e.end_date), { in: tz("Europe/Copenhagen") }),
        )
      : danishTime(e.end_date),
    location:
      "venue" in e.venue
        ? [e.venue.venue, e.venue.address, e.venue.city]
            .filter(Boolean)
            .join(", ")
        : undefined,
  }));

interface FacebookEvent {
  id: string;
  __typename?: string;
  name?: string;
  url?: string;
  is_canceled?: boolean;
  start_timestamp?: number;
  day_time_sentence?: string;
  event_place?: {
    contextual_name?: string;
    location?: { reverse_geocode?: { city?: string } } | null;
  } | null;
}

// The last day in a Facebook event's line of days, if it's on more than one:
// "Fr. 29. jan. 2027-31. jan. 2027". Not in one of a day: "Lø. 7. nov.", "Lø.
// 2. jan. 2027 kl. 09.00 CET"
const facebookLastDayRE = new RegExp(
  `-\\s*(\\d{1,2})\\.\\s*(${danishMonths.join("|")})[a-zæøå]*\\.?(?:\\s*(\\d{4}))?`,
  "i",
);

// The JSON in a Facebook page, or the JSON Facebook answers its queries with
const facebookJson = (text: string): unknown[] =>
  text.trimStart().startsWith("{")
    ? [JSON.parse(text)]
    : [
        ...text.matchAll(
          /<script type="application\/json"[^>]*>([^]*?)<\/script>/g,
        ),
      ].map(([, json]) => {
        try {
          return JSON.parse(json);
        } catch {
          return undefined;
        }
      });

// Every object in some JSON
const objectsIn = (value: unknown): object[] =>
  value && typeof value === "object"
    ? [value, ...Object.values(value).map(objectsIn).flat()]
    : [];

// A Facebook page's events, from the JSON its list of upcoming or past events
// is built from, as Facebook shows it to a browser that isn't logged in: the
// first several of them, or the next ones as it loads them on scrolling to
// the bottom. An event's name, link and place are in one object, and its
// start in another, each with the event's id
export function parseFacebookEvents(text: string) {
  const events = new Map<string, FacebookEvent>();
  for (const object of facebookJson(text).map(objectsIn).flat()) {
    const event = object as Partial<FacebookEvent>;
    if (
      typeof event.id === "string" &&
      (event.__typename === "Event" || "start_timestamp" in event)
    ) {
      events.set(event.id, {
        ...events.get(event.id),
        ...(event as FacebookEvent),
      });
    }
  }

  return [...events.values()]
    .filter((e) => e.name && e.start_timestamp && !e.is_canceled)
    .map((e) => {
      const start = new Date(e.start_timestamp! * 1000);
      const lastDay = e.day_time_sentence?.match(facebookLastDayRE);
      let end: Date | undefined;
      if (lastDay) {
        const [, day, month] = lastDay;
        const startYear = new TZDate(start, "Europe/Copenhagen").getFullYear();
        const endOf = (year: number) =>
          danishDayEnd(
            year,
            danishMonths.indexOf(month.toLowerCase()),
            Number(day),
          );
        end = lastDay[3]
          ? endOf(Number(lastDay[3]))
          : endOf(startYear) < start
            ? endOf(startYear + 1)
            : endOf(startYear);
      }
      const place = e.event_place?.contextual_name?.trim();
      const city = e.event_place?.location?.reverse_geocode?.city;
      return {
        id: e.id,
        title: e.name!.trim(),
        location:
          place && city && !place.toLowerCase().includes(city.toLowerCase())
            ? `${place}, ${city}`
            : place || city,
        url: e.url,
        start,
        end,
      };
    });
}

// Where a Facebook page's list of events goes on, if it does: the list's id,
// and the cursor to ask for the events after the ones so far with
export function facebookNextPage(text: string) {
  for (const object of facebookJson(text).map(objectsIn).flat()) {
    const { id, pageItems } = object as {
      id?: unknown;
      pageItems?: {
        page_info?: { end_cursor?: string; has_next_page?: boolean };
      };
    };
    const pageInfo = pageItems?.page_info;
    if (typeof id === "string" && pageInfo) {
      return pageInfo.has_next_page && pageInfo.end_cursor
        ? { id, cursor: pageInfo.end_cursor }
        : undefined;
    }
  }
  return undefined;
}

// Events from an iCalendar feed, each ending on its last day in Danish time.
// An all-day event's end is the day after it ("DTEND;VALUE=DATE:20270425"
// for the 24th), as Google Calendar and The Events Calendar give it, and some
// feeds leave out the end or VALUE=DATE ("DTSTART:20270424"). A repeating
// entry is left out, as it's a class, a holiday or an anniversary, not an
// event: Roskilde's weekly "Børn, begyndere", Sønderborg's yearly "Klubben
// Blev Grundlagt" of 1972. So is a single entry with the title of a weekly
// or daily one, a class's session moved or added by hand: Jundokan
// København's "Børne/ungdomshold (begyndere/øvede)" on the first Monday after
// Christmas, beside the Mondays' repeating entry
export const parseIcsEvents = (text: string) => {
  const events =
    convertIcsCalendar(
      undefined,
      text.replace(/^(DTSTART|DTEND):(\d{8})(?=\r?$)/gm, "$1;VALUE=DATE:$2"),
    ).events ?? [];
  const classTitle = (event: (typeof events)[number]) =>
    event.summary?.toLowerCase().replace(/\s+/g, " ").trim();
  const classTitles = new Set(
    events
      .filter(
        (e) =>
          e.recurrenceRule?.frequency === "WEEKLY" ||
          e.recurrenceRule?.frequency === "DAILY",
      )
      .map(classTitle),
  );
  return events
    .filter((e) => !e.recurrenceRule && !classTitles.has(classTitle(e)))
    .map((e) => {
      const end = !e.end
        ? endOfDay(e.start.date, { in: tz("Europe/Copenhagen") })
        : e.end.type === "DATE"
          ? allDayEnd(e.start.date, e.end.date)
          : isEqual(e.end.date, e.start.date)
            ? endOfDay(e.start.date, { in: tz("Europe/Copenhagen") })
            : e.end.date;
      return { ...e, end: { ...(e.end ?? e.start), date: end } };
    });
};

// The end of an all-day event's last day, in Danish time, from an end that's
// the day after it, as iCalendar, FullCalendar and mento.club give it: the
// 25th's midnight for an event on the 24th. Not before its first day
export const allDayEnd = (start: Date, end: Date) =>
  new Date(
    +endOfDay(max([start, addDays(end, -1, { in: tz("Europe/Copenhagen") })]), {
      in: tz("Europe/Copenhagen"),
    }),
  );

// A grade's tier, as a word of its own: "1kyu", "Kyu/Dan", not
// "Dangradueringstræning"
const tierRE = /(?<![a-zæøå])(?:kyu|mon|dan)(?![a-zæøå])/;

// Kids' classes: "Børnehold", "Mini-budo (5 - 7 år)", "Minibudo"
// …also a "kids" team named in one word: "NinjaKidz", "ShotoKids"
const kidsRE = /børn|\bmini-?budo\b|\bminibudo\b|\Bkid(?:s|zz?)\b/i;

export function getAgeAndRankFromClassName(
  className: string,
  options: {
    monGrades?: boolean;
    federation?: keyof typeof ranksByFederation;
  } = {},
): { ageRange: Range; rankRange: Range } {
  const named = getAgeAndRankFromGrades(className, options);
  // Belt colours give the grades in the club's belts, unless the name gives
  // them in kyu or dan: "Øvede – sortbælter", but "Begyndere (10. kyu/hvidt
  // bælte)"
  const belts =
    options.federation &&
    !/\b(?:kyu|dan)\b/i.test(className) &&
    getRankRangeFromBeltColors(
      className,
      ranksByFederation[options.federation],
    );
  if (belts) return upToDan({ ...named, rankRange: belts });
  // Dan candidates are the kyu grades preparing for it: those with the last
  // kyu's belt in the club's belts, or else 1. kyu. "Dan kandidater",
  // "Dan-gradueringsforberedelse", "Holdet for dem der træner mod sort bælte",
  // "Dangradueringstræning", "Træning til dan-graduering". A kyu grade the
  // name gives is where they start: "For 1.Kyu Børn Træning til
  // dan-graduering"
  if (
    /\bdan[- ]?(?:kandidat|graduerings?\s*(?:forberedelse|træning))|\btil dan[- ]?graduering|\bmod (?:sort(?:e)? bælte|dan)/i.test(
      className,
    )
  ) {
    const namedKyu = /(10|[1-9])\.?\s*kyu\b/i.exec(className)?.[1];
    // The kyu grades, not children's (mon, IOGKF's ho kyu) or "ho dan"
    const kyus = options.federation
      ? ranksByFederation[options.federation].filter(
          (rank) => rank.index >= -10.5 && rank.index <= -1,
        )
      : [];
    const last = kyus.find((rank) => rank.index === -1);
    const candidates = kyus.filter(
      (rank) => rank.colors.join() === last?.colors.join(),
    );
    return {
      ...named,
      rankRange: {
        min: namedKyu
          ? -Number(namedKyu)
          : Math.min(-1, ...candidates.map((rank) => rank.index)),
        // …and the dan grades with them: "mod sort bælte eller Dan-grader",
        // "1.Kyu Voksne + Sortbælte"
        max: /\b(?:eller|og)\s+dan|\+\s*sort/i.test(className) ? null : -1,
      },
    };
  }
  return upToDan(named);
}
// Grades up to black belt are open above: "Brun/Sort bælter", "1. kyu - 1.
// dan", "Sortbæltehold"
const upToDan = (grades: { ageRange: Range; rankRange: Range }) =>
  grades.rankRange.max === 0
    ? { ...grades, rankRange: { ...grades.rankRange, max: null } }
    : grades;
function getAgeAndRankFromGrades(
  className: string,
  {
    monGrades = true,
    federation,
  }: { monGrades?: boolean; federation?: keyof typeof ranksByFederation } = {},
): { ageRange: Range; rankRange: Range } {
  // A ho kyu is where the club's belts put it: half a grade below its kyu in
  // Jundokan's, a child's grade like mon in IOGKF's. Without them, half a
  // grade: "9. ho kyu" is -9.5
  const hoKyu = (n: number) =>
    (federation &&
      ranksByFederation[federation].find((rank) => rank.name === `${n}. ho kyu`)
        ?.index) ??
    -n - 0.5;
  let lClassName = className
    .trim()
    .toLowerCase()
    .replace("kyu junior", "mon")
    // "1. kyu. og Dan"
    .replace(/\b(kyu|mon|dan)\./g, "$1")
    // Mon grades: "9.monkyu-1.kyu", "9. mon/kyu", "9. mon-kyu"
    .replace(/mon\s*[/-]?\s*kyu/g, "mon")
    // Beginners carrying on aren't beginners: "videregående begyndere (9.-7.
    // kyu)"
    .replace(/videregående begyndere/g, "videregående")
    // "6-16 year old", "16+ years old"
    .replace(/\b(?:years?|yrs?)(?: old)?\b/g, "år")
    // A team's number isn't an age or a grade: "Hold 10, Begyndere 6–7 år"
    .replace(/\bhold\s*\d+\b/g, "hold")
    // Who a class is shared with isn't who it's for: "Kata træning fælles
    // med børneholdet"
    .replace(/\s*\bfælles med\b.*$/, "");
  // Kids' kyu grades are mon grades: "Børn 5 - 4kyu-2kyu"
  if (
    monGrades &&
    kidsRE.test(lClassName) &&
    !/\bung(?:e|dom)\b/.test(lClassName)
  ) {
    lClassName = lClassName.replace(/kyu/g, "mon");
  }

  // Ages: the numbers right before "år", "7-13år", "3 & 4 årige", "7- ca. 10
  // år", "15-99+ år", but not the stripes in "Hvid m. snip 1-4 + Nybegyndere
  // 7-13år"
  const ages = [
    ...lClassName.matchAll(
      /\d+(?:(?:\s*(?:[-–,&+]|til|og|ca\.))+\s*\d+)*[\s+-]*(?=år)/g,
    ),
  ].flatMap(([run]) => run.match(/\d+/g)!.map(Number));
  // Grades: the numbers before each "kyu", "mon" or "dan", back to the
  // mention before: "8-14 år, 10.-9. mon". They're in the first tier named,
  // "Børn 9. monkyu - 1.kyu" being mon grades, except dan grades: "3. kyu -
  // 4. dan". 1. dan is the first grade above 1. kyu (-1): 0, then 1, 2, …
  const tier = tierRE.exec(lClassName)?.[0];
  const gradeSet = new Set<number>();
  let from = 0;
  for (const { 0: mention, index } of lClassName.matchAll(
    new RegExp(`år|${tierRE.source}`, "g"),
  )) {
    if (mention !== "år") {
      const inTier = mention === "dan" ? "dan" : tier;
      for (const [, n, ho] of lClassName
        .slice(from, index)
        .matchAll(/(\d+)(\.?\s*ho\b)?/g)) {
        gradeSet.add(
          inTier === "mon"
            ? -Number(n) - 10
            : inTier === "dan"
              ? Number(n) - 1
              : ho
                ? hoKyu(Number(n))
                : -Number(n),
        );
      }
    }
    from = index + mention.length;
  }
  const grades = [...gradeSet];

  // Named programmes' ages, unless the name gives them
  const ageRange: Range = lClassName.includes("forældre/børn")
    ? { min: 5, max: 9 }
    : lClassName.includes("mini bushi")
      ? { min: 3, max: 5 }
      : { min: null, max: null };

  // An age and up: "Voksne (14-)", "Voksenhold (15-xx år)", "15 år og
  // opefter", "+13 år", "Voksne (>15 år)", "fra 15 år", "over 15 år", "40+",
  // "9 år+", "7+ år", "Børn der er fyldt 8 år", and one digit ending the
  // name: "Shōrin-Ryū Kids 8+", but not "Børn 5+6"
  const minAge =
    /\b([1-9][0-9]?)\s*-\s*(?:xx\s*år|\)|$)/.exec(lClassName)?.[1] ??
    /([1-9][0-9]?) år og op/.exec(lClassName)?.[1] ??
    /(?:\+|>|minimum|fra|over|fyldt) ?(?:ca\. ?)?([1-9][0-9]?) ?år/.exec(
      lClassName,
    )?.[1] ??
    /([1-9][0-9]?) ?år ?\+|([1-9][0-9]?) ?\+ ?år|([1-9][0-9])\+|\s([1-9])\+$/
      .exec(lClassName)
      ?.slice(1)
      .find(Boolean);
  if (minAge) ageRange.min = Number(minAge);
  // An age and down: "til og med 15 år", "op til ca. 14 år", and "under 10
  // år", which is up to 9
  const under = /under ([1-9][0-9]?) ?år/.exec(lClassName)?.[1];
  const maxAge =
    /(?:til og med|op til) (?:ca\. ?)?([1-9][0-9]?) ?år/.exec(
      lClassName,
    )?.[1] ??
    (under && String(Number(under) - 1));
  if (maxAge) ageRange.max = Number(maxAge);
  if (ages.length > 1) {
    ageRange.min = Math.min(...ages);
    ageRange.max = Math.max(...ages);
  }
  // "Under 8 år" still bounds the ages above it, which counted its 8:
  // "Shotokids / Minikarate 4-7 år (hold for børn under 8 år)"
  if (under && ageRange.max != null && ageRange.max >= Number(under)) {
    ageRange.max = Number(under) - 1;
  }
  // One age, for children of that age: "Kobra (5 årige)", "Mini (5 år)". Not
  // after a word that makes it a bound, "under 16 år", nor an adult's age,
  // which is where they start: "Voksne (18 år)"
  const oneAge =
    ages.length === 1 &&
    ages[0] < 13 &&
    !minAge &&
    !maxAge &&
    /(?<!under\s*)(?:(?<![\d\p{L}])\d+\s*-?\s*årige\b|\(\s*\d+\s*år\s*\))/u.test(
      lClassName,
    );
  if (oneAge) ageRange.min = ageRange.max = ages[0];
  // School years, where there are no ages: 1. klasse is 7 years old. "1.-3.
  // klasse", "Børn 1. klasse til og med 3. klasse", "fra 4. klasse og op",
  // "Karate 4 kl.+"
  const schoolYears = [
    ...lClassName.matchAll(
      /(\d{1,2})\.?(?:\s*[-–]\s*(\d{1,2})\.?)?\s*(?:klasse|kl\b\.?)(\s*\+|\s+og op)?/g,
    ),
  ];
  if (!ages.length && !minAge && !maxAge && schoolYears.length) {
    const years = schoolYears.flatMap(([, a, b]) =>
      [a, b].filter(Boolean).map((n) => Number(n) + 6),
    );
    const open =
      years.length === 1 &&
      (!!schoolYears[0][3] ||
        /\bfra\s*$/.test(lClassName.slice(0, schoolYears[0].index)));
    ageRange.min = Math.min(...years);
    ageRange.max = open ? null : Math.max(...years);
  }

  // Every age, though another age is some of the class's: "9. kyu (fra 15
  // år) samt 8. og 7. kyu (alle aldre)". Unless the youngest welcome come
  // after it: "Voksne Kyu grader alle aldre + 18 (juniorer fra 13 år er
  // velkommen)"
  const allAges = lClassName.indexOf("alle aldre");
  if (allAges >= 0) {
    const youngest = /(?:fra|fyldt) ?([1-9][0-9]?) ?år/.exec(
      lClassName.slice(allAges),
    )?.[1];
    Object.assign(ageRange, {
      min: youngest ? Number(youngest) : null,
      max: null,
    });
  }
  if (!isBounded(ageRange) && /\bkidzz?\b/.test(lClassName)) {
    Object.assign(ageRange, { min: 5, max: 9 });
  } else if (!isBounded(ageRange) && lClassName.includes("karate kids")) {
    Object.assign(ageRange, { min: 6, max: 8 });
  }

  const rankRange: Range = { min: -10.5, max: null };

  // Kids' grades: "Børnehold", but not "Voksne/Børn" (adults and kids
  // together) or "Børn 6 - 1kyu-Dan" (up to junior dan); "Mon hold" without
  // naming one
  if (
    monGrades &&
    ((kidsRE.test(lClassName) &&
      !/\bung(?:e|dom)\b|voks(?:e)?n|dan/.test(lClassName)) ||
      (/\bmon\b/.test(lClassName) && !grades.length))
  ) {
    Object.assign(rankRange, { min: null, max: -11 });
  }
  // Too young for grades: "Mini bushi", "Kidzz", "Karate Kids", "Kids Hold 1",
  // "Minikarate (4-5 år)", "Mini-karate", "Minibørn"
  if (
    /mini bushi|mini[- ]?(?:karate|børn)|\bkidzz?\b|\bkids\b/.test(lClassName)
  ) {
    Object.assign(rankRange, { min: null, max: -21 });
  }
  // Parents with their kids, but not "børn og evt. forældre", or a class for
  // adults too: "Begynderhold for voksne, forældre og børn"
  if (
    /forældre/.test(lClassName) &&
    !/\bevt\.? forældre|voksne/.test(lClassName)
  ) {
    rankRange.max = -21;
  }

  // A kyu grade and up: "4. kyu +", "1 kyu-Dan", "(+ 7 KYU)", "Min. 6. kyu",
  // "over 5 kyu", "2. kyu/sort", "(3.- kyu)"
  const kyuAndUp =
    /(\d+)\.-\s*kyu/.exec(lClassName)?.[1] ??
    /(\d+)\.? ?kyu ?[-+|og op]/.exec(lClassName)?.[1] ??
    /\+\s*(10|[1-9])\.? ?kyu/.exec(lClassName)?.[1] ??
    /(?:minimum|min\.|fra|over).*(10|[1-9])\.? ?kyu/.exec(lClassName)?.[1];
  const minKyu = kyuAndUp ?? /^(\d+)\. kyu/.exec(lClassName)?.[1];
  if (minKyu) rankRange.min = -Number(minKyu);
  // Up to one: "Begynder – 9. kyu", "Nye-5kyu" (but not "Øvede – 6. kyu og
  // op" or "Øvede – 2. kyu - sortbælter"), "til og med graduerede 4. kyu"
  const maxKyu =
    /[-–] ?(\d+)\.? ?kyu(?! ?(?:og op|\+|[-–]))/.exec(lClassName)?.[1] ??
    /til og med (?:\p{L}+ )?(\d+)\. kyu/u.exec(lClassName)?.[1];
  if (maxKyu) rankRange.max = -Number(maxKyu);
  if (grades.length > 1) {
    rankRange.min = Math.min(...grades);
    rankRange.max = Math.max(...grades);
  }
  // Up through the dan grades: "4.-1. kyu og Dan"
  if (/kyu\s*(?:og|-)\s*dan/.test(lClassName)) rankRange.max = null;
  // One grade: "Træning for 9. kyu"
  const onlyKyu = /\bfor (10|[1-9])\.? ?kyu$/.exec(lClassName)?.[1];
  if (onlyKyu) rankRange.min = rankRange.max = -Number(onlyKyu);

  const monMax = /til.*(10|[1-9])\. mon/i.exec(lClassName)?.[1];
  if (monMax) rankRange.max = -Number(monMax) - 10;
  const monMin =
    /(10|[1-9])\. mon(.+)(og op|\+)/i.exec(lClassName)?.[1] ??
    // "1mon-dan"
    /(10|[1-9])\.? ?mon ?[-+]\s*dan/i.exec(lClassName)?.[1] ??
    // "Børn, over 5 kyu" (kids' kyu grades are mon grades)
    /(?:minimum|min\.|fra|over) (10|[1-9])\.? ?mon/i.exec(lClassName)?.[1] ??
    // "Katahold for børn (+ 7 KYU)"
    /\+\s*(10|[1-9])\.? ?mon/i.exec(lClassName)?.[1];
  if (monMin) rankRange.min = -Number(monMin) - 10;
  // Dan grades only: "Dan-hold", "2. dan og op". Not "1 kyu-Dan", which
  // starts at 1. kyu, or "1.-3. dan", a range above
  if (
    /(?:\d|\b)dan\b/.test(lClassName) &&
    !/kyu|mon/.test(lClassName) &&
    grades.length < 2
  ) {
    rankRange.min = grades[0] ?? 0;
  }

  if (lClassName.includes("voksne") && lClassName.includes("begyndere")) {
    rankRange.min = -10.5;
  }
  if (
    monGrades &&
    kidsRE.test(lClassName) &&
    lClassName.includes("begyndere") &&
    // …unless the grades given start below: "Begyndere (børn) 14-11 kyu"
    !(rankRange.min !== null && rankRange.min < -20.5)
  ) {
    rankRange.min = -20.5;
  }

  if (ageRange.max !== null && ageRange.max < 13) {
    rankRange.min = null;
  }
  // One kyu grade with nothing bounding it is the team's grade: "Tigerne, 7 -
  // 9 år, 10 kyu", "Delfiner, 6 - 9 år, 7. kyu"
  if (
    grades.length === 1 &&
    grades[0] >= -10 &&
    grades[0] < 0 &&
    tier === "kyu" &&
    !kyuAndUp &&
    !maxKyu &&
    !onlyKyu &&
    !/begynd|\bnye\b|\bdan\b|sort/.test(lClassName)
  ) {
    rankRange.min = rankRange.max = grades[0];
  }

  // Beginners, which includes white belts: "begyndere", "Nybegynder", "Nye"
  const mentionsBeginners = /begynd|\bnye\b/.test(lClassName);
  // "Nye og let øvede – 8-7 kyu", "Nye børn/ungdom + 10. kyu - 9. ho kyu":
  // new students start in white
  if (mentionsBeginners && rankRange.min !== null && rankRange.min > -10.5) {
    rankRange.min = -10.5;
  }
  // Beginners and one kyu grade are beginners up to it: "Begyndere (10.
  // kyu/hvidt bælte)", "Voksne, begyndere + 10. kyu". Not a grade they start
  // from: "fra 8. kyu", "5. kyu og op"
  if (
    mentionsBeginners &&
    grades.length === 1 &&
    grades[0] >= -10 &&
    grades[0] < 0 &&
    rankRange.max === null &&
    !/(?:fra|over|min\.?|minimum)\s*\d+\.?\s*kyu|kyu\s*(?:\+|og op|op)/.test(
      lClassName,
    )
  ) {
    rankRange.max = grades[0];
  }
  // "Brun/sortbælter": brown belts are 3. to 1. kyu, unless brown is the top
  // of a range of colours: "GRØN- BLÅ – BRUN"
  if (
    /\bbrun/.test(lClassName) &&
    !/\b(?:hvid|gul|orange|rød|grøn|blå|lilla)/.test(lClassName) &&
    rankRange.min === -10.5
  ) {
    rankRange.min = -3;
  }
  // "Øvede", "let øvet": not white belts ("Prøvetræning" isn't one)
  if (
    /øve(?:de|t)\b/.test(lClassName) &&
    !mentionsBeginners &&
    (rankRange.min === null || rankRange.min === -10.5)
  ) {
    if (rankRange.max === null) {
      rankRange.min = -10;
    } else if (
      rankRange.max !== null &&
      rankRange.max <= -11 &&
      rankRange.max > -21
    ) {
      // Kids' grades: "Børn - øvede" starts at 10. mon
      rankRange.min = -20;
    }
  }
  // "Kyu-grader": a class for kyu grades excludes white belts, unless
  // beginners are mentioned too ("Nye og Kyu grader"), or it's open to
  // everyone up to a grade ("til og med 7. kyu")
  if (/\bkyu\b/.test(lClassName) && !mentionsBeginners && anyGrade(rankRange)) {
    rankRange.min = -10;
  }
  // Beginners up to a mon grade start as kids: "Begynder til og med 9. mon"
  if (
    rankRange.min === -10.5 &&
    rankRange.max !== null &&
    rankRange.max < -10
  ) {
    rankRange.min = -20.5;
  }
  // "15 - 109 år": booking systems' way of saying no upper limit, and "12 -
  // 96 år" a club's slip for it
  if (ageRange.max !== null && ageRange.max >= 90) ageRange.max = null;
  // …and "0 - 10 år", of no lower limit
  if (ageRange.min === 0) ageRange.min = null;
  return { rankRange, ageRange };
}

// Hyphens, en dashes and em dashes: "18-19", "18.00 – 20.00", "18.00—20.00".
// A zero too many after the start's minutes is a slip, and so is a dot:
// "18.100 - 19.40", "17.00.- 19.30"
export const timeRangeRE =
  /(\d{1,2})(?:([:\.]\d{2})0?\.?)? ?[–—-] ?(\d{1,2})([:\.]\d{2})?/;
// Every time range in a line, not running into another digit: "15 - 109 år"
// isn't 15-10
const timeRangesRE = new RegExp(`${timeRangeRE.source}(?!\\d)`, "g");

export interface TimeRange {
  start: Date;
  end: Date;
}
export const safeParseTimeRange = (text: string, now: Date) => {
  const match = !/år/i.test(text) && timeRangeRE.exec(text);
  if (!match) return null;
  const [startHour, startMinute = "0", endHour, endMinute = "0"] = match
    .slice(1)
    .map((part) => part?.replace(/^[:.]/, ""));
  // Clubs give their times in Danish time, whatever the server's time zone
  const at = (hour: string, minute: string) => {
    const date = new TZDate(now, "Europe/Copenhagen");
    date.setHours(Number(hour), Number(minute), 0, 0);
    return new Date(+date);
  };
  return { start: at(startHour, startMinute), end: at(endHour, endMinute) };
};

// The next time a class starts after now, at its time of day in Danish time,
// also across a change to or from summer time
export function getNextStartAndEnd(
  timeRange: { start: Date; end: Date },
  weekday: Weekday,
  now: Date,
) {
  const start = new TZDate(timeRange.start, "Europe/Copenhagen");
  const next = new TZDate(now, "Europe/Copenhagen");
  next.setHours(start.getHours(), start.getMinutes(), 0, 0);
  // RRule's weekdays start on Monday (0), Date's on Sunday (0)
  while (next.getDay() !== (weekday.weekday + 1) % 7 || next <= now) {
    next.setDate(next.getDate() + 1);
  }
  const duration = timeRange.end.getTime() - timeRange.start.getTime();
  return {
    nextStart: new Date(+next),
    nextEnd: new Date(+next + duration),
  };
}

// Danish belt colour names, as drawn in the rank scales
const beltColors: Record<string, string> = {
  hvid: "#fff",
  gul: "#ff0",
  orange: "#f60",
  rød: "#d00",
  grøn: "#217821",
  blå: "#04a",
  lilla: "purple",
  violet: "purple",
  brun: "#784421",
  sort: "#333",
};

// A colour word: "gult", "brune", "sortbælter", "Hvidbæltehold", but not
// "Rødovre"
const beltColorWordRE = new RegExp(
  `^(${Object.keys(beltColors).join("|")})(?:t|e|ne)?(?:bælter?|bæltet)?(?:hold)?$`,
);

/**
 * Grades for a class named by belt colours, using a federation's scale:
 * "Gul" -> 9.-8. kyu, "GRØN- BLÅ – BRUN" -> 7.-1. kyu
 */
export function getRankRangeFromBeltColors(
  className: string,
  ranks: BeltScale,
): { min: number; max: number } | null {
  const words = className.toLowerCase().match(/\p{L}+/gu) ?? [];
  const indices = words
    .map((word) => beltColors[beltColorWordRE.exec(word)?.[1] ?? ""])
    .filter(Boolean)
    .flatMap((color) =>
      ranks.filter((rank) => rank.colors[0] === color).map((r) => r.index),
    );
  // "Farvede bælter": every grade but the white belts, and with them too when
  // beginners come along: "Farvede bælter unge og begynder voksne"
  if (words.some((word) => /^farve(?:de|t)$/.test(word))) {
    const withBeginners = words.some((word) => /^(?:begynd|nye$)/.test(word));
    indices.push(
      ...ranks
        .filter((rank) => withBeginners || rank.colors[0] !== beltColors.hvid)
        .map((rank) => rank.index),
    );
  }
  // Beginners up to a colour start in white: "Nybegyndere-gul"
  if (
    indices.length &&
    words.some((word) => /^(?:ny)?begynd/.test(word)) &&
    !words.some((word) => /^farve(?:de|t)$/.test(word))
  ) {
    indices.push(
      ...ranks
        .filter((rank) => rank.colors[0] === beltColors.hvid)
        .map((rank) => rank.index),
    );
  }
  if (!indices.length) return null;
  // A colour is the kyu grades', not also children's in it: IOGKF's yellow
  // 7. ho kyu, a track of its own like mon
  const kyus = indices.filter((index) => index >= -10.5);
  const grades = kyus.length ? kyus : indices;
  // "Fra gult bælte og opefter", "KATA (grøn+)": and every grade above
  const andUp = /\bog\s+op(?:efter)?\b|\p{L}\+/iu.test(className);
  return {
    min: Math.min(...grades),
    max: andUp
      ? Math.max(...ranks.map((rank) => rank.index))
      : Math.max(...grades),
  };
}
