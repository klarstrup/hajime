import { NuqsAdapter } from "nuqs/adapters/next/app";

// Only the class list keeps its filters in the URL: the other pages go without
// nuqs
export default function HoldLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <NuqsAdapter>{children}</NuqsAdapter>;
}
