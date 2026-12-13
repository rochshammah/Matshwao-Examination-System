import { useState } from "react";
import { getGetSchoolsQueryKey, useGetSchools } from "@workspace/api-client-react";
import type { CurrentUser } from "@workspace/api-client-react";

/** Which school the signed-in person is working in, and what they can do there. */
export function useSchoolScope(current: CurrentUser) {
  const admin = current.platformRole === "platform_admin";
  const schools = useGetSchools({ status: "active" }, { query: { queryKey: getGetSchoolsQueryKey({ status: "active" }), enabled: admin } });
  const [selected, setSelected] = useState("");
  const memberships = current.memberships;
  const preferred = memberships.find((m) => m.role === "super_teacher")?.schoolId ?? memberships[0]?.schoolId ?? "";
  const options = admin ? (schools.data ?? []).map((s) => ({ id: s.id, name: s.name })) : memberships.map((m) => ({ id: m.schoolId, name: m.schoolName }));
  const schoolId = options.some((o) => o.id === selected) ? selected : admin ? "" : preferred;
  const role = admin ? "super_teacher" : memberships.find((m) => m.schoolId === schoolId)?.role;
  return { schoolId, setSelected, options, canManage: admin || role === "super_teacher", role, loading: admin && schools.isLoading };
}
