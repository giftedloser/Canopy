import type { ReactNode } from "react";

/** The heading every list page shares: a large name, a count and the actions. */
export function PageHead({ title, count, children }: { title: string; count?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-end gap-4 pb-5 pt-8">
      <h1 className="text-2xl">{title}</h1>
      {count != null && <p className="pb-1 text-lg text-soft">{count}</p>}
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </div>
  );
}

/** A list with room for the detail panel on its right. */
export function SplitPage({ children, panel }: { children: ReactNode; panel?: ReactNode }) {
  return (
    <div className="relative flex h-full">
      <div className="flex min-w-0 flex-1 flex-col pl-10 pr-7 max-[1080px]:pl-6 max-[1080px]:pr-4">{children}</div>
      {panel}
    </div>
  );
}
