import type { AssignmentPolicy, MaintenanceState } from "../../../shared/types";
import { activeMembers } from "../../org/format";

export function newDefaultPolicy(
  state: MaintenanceState,
  anchorDate: string,
): AssignmentPolicy {
  return {
    mode: "rotation",
    memberIds: activeMembers(state).map((person) => person.id),
    rotationCycle: "week",
    anchorDate,
  };
}

export interface PolicyFormValues {
  mode: AssignmentPolicy["mode"];
  rotationMemberIds: string[];
  primaryMemberId: string;
  backupMemberIds: string[];
  rotationCycle: AssignmentPolicy["rotationCycle"];
}

export function policyFormValues(
  state: MaintenanceState,
  policy: AssignmentPolicy,
): PolicyFormValues {
  const fixed = policy.mode === "fixed";
  return {
    mode: policy.mode,
    rotationMemberIds: fixed ? [] : policy.memberIds,
    primaryMemberId: fixed
      ? (policy.memberIds[0] ?? "")
      : (state.team.find((person) => person.active)?.id ?? ""),
    backupMemberIds: fixed ? policy.memberIds.slice(1) : [],
    rotationCycle: policy.rotationCycle,
  };
}

export function policyFromForm(
  values: PolicyFormValues,
  anchorDate: string,
): AssignmentPolicy {
  return {
    mode: values.mode,
    memberIds:
      values.mode === "fixed"
        ? [values.primaryMemberId, ...values.backupMemberIds].filter(
            (id, index, ids) => id && ids.indexOf(id) === index,
          )
        : values.rotationMemberIds,
    rotationCycle: values.rotationCycle,
    anchorDate,
  };
}

export function policyError(values: PolicyFormValues) {
  return policyFromForm(values, "").memberIds.length
    ? undefined
    : "Choose at least one eligible person for this assignment.";
}
