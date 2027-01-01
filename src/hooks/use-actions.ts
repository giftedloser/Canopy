import { useMemo } from "react";
import { toast } from "sonner";
import { useToggleComputer } from "@/hooks/use-ad-computers";
import { useRemoveGroupMember } from "@/hooks/use-ad-groups";
import { useToggleUser, useUnlockUser } from "@/hooks/use-ad-users";
import { notifyActionError } from "@/lib/feedback";
import { useActionStore } from "@/stores/action-store";

/** Runs a one-click change, marks the account busy and says how it went. */
async function run(key: string, change: () => Promise<unknown>, done: string, failed: string) {
  const { setBusy } = useActionStore.getState();
  const id = key.toLowerCase();
  setBusy(id, true);
  try {
    await change();
    toast.success(done);
    return true;
  } catch (error) {
    notifyActionError(error, { fallback: failed, cancelled: "Nothing was changed" });
    return false;
  } finally {
    setBusy(id, false);
  }
}

export function useActions() {
  const unlock = useUnlockUser().mutateAsync;
  const toggleUser = useToggleUser().mutateAsync;
  const toggleComputer = useToggleComputer().mutateAsync;
  const removeMember = useRemoveGroupMember().mutateAsync;

  return useMemo(
    () => ({
      unlock: (sam: string, name = sam) => run(sam, () => unlock(sam), `${name} is unlocked`, `Could not unlock ${name}`),
      toggleUser: (sam: string, name: string, enable: boolean) =>
        run(sam, () => toggleUser({ sam, enable }), `${name} is ${enable ? "enabled" : "disabled"}`, `Could not ${enable ? "enable" : "disable"} ${name}`),
      toggleComputer: (name: string, enable: boolean) =>
        run(name, () => toggleComputer({ name, enable }), `${name} is ${enable ? "enabled" : "disabled"}`, `Could not ${enable ? "enable" : "disable"} ${name}`),
      removeMember: (group: string, groupName: string, member: string, memberName: string) =>
        run(`${group}:${member}`, () => removeMember({ group, member }), `${memberName} was removed from ${groupName}`, `Could not remove ${memberName}`),
    }),
    [unlock, toggleUser, toggleComputer, removeMember]
  );
}
