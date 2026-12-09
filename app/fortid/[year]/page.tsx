import { notFound } from "next/navigation";
import { getSortedEvents } from "../../../sources/sourceUtils";
import { PastYear, pastYears } from "../PastYear";

export async function generateStaticParams() {
  const events = await getSortedEvents({ cotemporality: "past" });
  return pastYears(events).map((year) => ({ year: String(year) }));
}

export const instant = false;
export default async function FortidYear({
  params,
}: PageProps<"/fortid/[year]">) {
  const { year } = await params;
  if (!/^\d{4}$/.test(year)) notFound();

  return <PastYear year={Number(year)} />;
}
