import { useState } from "react";
import { FolderInput, Monitor, MonitorOff } from "lucide-react";
import { AgeRings } from "@/components/rings/marks";
import { AllFields, Fact, Facts, Inspector, InspectorHead, managerName, Tabs, WhereItLives } from "@/components/shared/inspector";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { GroupList } from "@/components/users/user-detail-sheet";
import { Button } from "@/components/ui/button";
import type { Action } from "@/components/ui/menu";
import { StatusText, statusOf } from "@/components/ui/status";
import { useActions } from "@/hooks/use-actions";
import { useComputerDetail, useComputerGroups } from "@/hooks/use-ad-computers";
import type { AdComputer } from "@/lib/types";
import { asList, formatDate, formatDateTime, relativeTime } from "@/lib/utils";
import { openAction, useBusy } from "@/stores/action-store";

export function computerActions(computer: AdComputer, actions: ReturnType<typeof useActions>): Action[] {
  const name = computer.Name;
  return [
    { label: "Move", icon: FolderInput, run: () => openAction({ kind: "move", type: "computer", id: name, name, dn: computer.DistinguishedName }) },
    computer.Enabled === false
      ? { label: "Enable computer", icon: Monitor, run: () => void actions.toggleComputer(name, true) }
      : { label: "Disable computer", icon: MonitorOff, danger: true, run: () => void actions.toggleComputer(name, false) },
  ];
}

export function ComputerInspector({ name, onClose }: { name: string; onClose: () => void }) {
  const [tab, setTab] = useState<"details" | "groups" | "fields">("details");
  const detail = useComputerDetail(name);
  const groups = useComputerGroups(name, tab === "groups");
  const actions = useActions();
  const busy = useBusy(name);
  const computer = detail.data?.computer;

  if (!computer) {
    return (
      <Inspector label={name} onClose={onClose}>
        {detail.error ? (
          <ErrorState className="m-7 mt-16" title={`Could not open ${name}`} error={detail.error} onRetry={detail.refetch} />
        ) : (
          <LoadingState className="h-full" label="Opening the computer" />
        )}
      </Inspector>
    );
  }

  const off = computer.Enabled === false;
  const spns = asList<string>(computer.ServicePrincipalNames);
  const text = (key: string) => (computer[key] as string | null | undefined) ?? null;
  return (
    <Inspector label={computer.Name} onClose={onClose}>
      <InspectorHead
        mark={<AgeRings id={computer.Name} created={computer.WhenCreated} off={off} />}
        title={computer.Name}
        detail={computer.Description || computer.OperatingSystem}
      >
        <div className="mt-5 flex items-center gap-2">
          <Button look={off ? "primary" : "outline"} icon={off ? Monitor : MonitorOff} busy={busy} onClick={() => actions.toggleComputer(computer.Name, off)}>
            {off ? "Enable" : "Disable"}
          </Button>
          <Button icon={FolderInput} onClick={() => openAction({ kind: "move", type: "computer", id: computer.Name, name: computer.Name, dn: computer.DistinguishedName })}>
            Move
          </Button>
          <StatusText status={statusOf(computer)} className="ml-auto" />
        </div>
        {detail.error && <ErrorState className="mt-4" title="Some details did not load" error={detail.error} onRetry={detail.refetch} />}
      </InspectorHead>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "details", label: "Details" },
          { value: "groups", label: "Groups" },
          { value: "fields", label: "All fields" },
        ]}
      />
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-7">
        {tab === "details" && (
          <>
            <Facts title="Network">
              <Fact label="DNS name" value={computer.DNSHostName as string} copy={computer.DNSHostName as string} />
              <Fact label="IP address" value={computer.IPv4Address === undefined ? undefined : (computer.IPv4Address ?? "Not in DNS")} copy={computer.IPv4Address ?? undefined} />
              <Fact label="Last sign-in" value={computer.LastLogonDate ? `${formatDateTime(computer.LastLogonDate)}, ${relativeTime(computer.LastLogonDate)}` : "Never"} />
            </Facts>
            <Facts title="System">
              <Fact label="Runs" value={computer.OperatingSystem} />
              <Fact label="Version" value={computer.OperatingSystemVersion} />
              <Fact label="Service pack" value={text("OperatingSystemServicePack")} />
            </Facts>
            <Facts title="Record">
              <Fact label="Location" value={text("Location")} />
              <Fact label="Managed by" value={managerName(computer.ManagedBy)} />
              <WhereItLives dn={computer.DistinguishedName} />
              <Fact label="Created" value={formatDate(computer.WhenCreated, "Unknown") || undefined} />
              <Fact label="Changed" value={computer.WhenChanged === undefined ? undefined : formatDateTime(computer.WhenChanged, "Unknown")} />
            </Facts>
            {spns.length > 0 && (
              <section className="py-4">
                <h3 className="mb-2 text-base font-semibold tracking-normal">Service names (SPNs)</h3>
                <ul className="select-text space-y-1 font-mono text-sm text-soft [overflow-wrap:anywhere]">
                  {spns.map((spn) => (
                    <li key={spn}>{spn}</li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {tab === "groups" && <GroupList query={groups} emptyText={`${computer.Name} is not in any groups`} member={computer.Name} />}
        {tab === "fields" && (detail.isPlaceholderData ? <LoadingState label="Loading fields" /> : <AllFields record={computer} />)}
      </div>
    </Inspector>
  );
}
