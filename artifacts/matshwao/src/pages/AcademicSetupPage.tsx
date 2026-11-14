import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAcademicConfigurationQueryKey,
  getGetCurrentUserQueryKey,
  getGetSchoolsQueryKey,
  useCreateAcademicYear,
  useCreateSubject,
  useGetAcademicConfiguration,
  useGetCurrentUser,
  useGetSchools,
  useUpdateAcademicYear,
  useUpdateClassStatus,
  useUpdateDepartmentAssignment,
  useUpdateGradeBoundaries,
  useUpdateSubject,
} from "@workspace/api-client-react";
import type {
  AcademicConfiguration,
  AcademicYearInput,
  GradeBoundary,
  SubjectInput,
} from "@workspace/api-client-react";
import { AlertCircle, BookOpen, CalendarDays, GraduationCap, Layers3, Settings2 } from "lucide-react";
import { DepartmentsTab } from "./academic/DepartmentsTab";
import { ClassesTab } from "./academic/ClassesTab";
import { AcademicYearsTab } from "./academic/AcademicYearsTab";
import { SubjectsTab } from "./academic/SubjectsTab";
import { GradingTab } from "./academic/GradingTab";

type TabId = "departments" | "classes" | "years" | "subjects" | "grading";
const tabs: Array<{ id: TabId; label: string; icon: typeof GraduationCap }> = [
  { id: "departments", label: "Departments", icon: Layers3 },
  { id: "classes", label: "Standards & classes", icon: GraduationCap },
  { id: "years", label: "Academic years", icon: CalendarDays },
  { id: "subjects", label: "Subjects", icon: BookOpen },
  { id: "grading", label: "Grading", icon: Settings2 },
];

type Notice = { kind: "success" | "error"; message: string };

export default function AcademicSetupPage() {
  const queryClient = useQueryClient();
  const [schoolId, setSchoolId] = useState("");
  const [tab, setTab] = useState<TabId>("departments");
  const [notice, setNotice] = useState<Notice | null>(null);
  const currentUser = useGetCurrentUser({
    query: { queryKey: getGetCurrentUserQueryKey() },
  });
  const schools = useGetSchools(
    { status: "active" },
    {
      query: {
        queryKey: getGetSchoolsQueryKey({ status: "active" }),
        staleTime: 60_000,
      },
    },
  );
  const configuration = useGetAcademicConfiguration(schoolId, {
    query: {
      queryKey: getGetAcademicConfigurationQueryKey(schoolId),
      enabled: Boolean(schoolId),
    },
  });

  const onSuccess = (updated: AcademicConfiguration) => {
    if (schoolId) {
      queryClient.setQueryData(
        getGetAcademicConfigurationQueryKey(schoolId),
        updated,
      );
    }
    setNotice({ kind: "success", message: "Academic settings saved." });
  };
  const onError = (error: unknown) => {
    setNotice({
      kind: "error",
      message:
        error instanceof Error
          ? error.message
          : "The change could not be saved. Check your access and try again.",
    });
  };

  const assignDepartmentHod = useUpdateDepartmentAssignment({
    mutation: { onSuccess, onError },
  });
  const updateClass = useUpdateClassStatus({
    mutation: { onSuccess, onError },
  });
  const createYear = useCreateAcademicYear({
    mutation: { onSuccess, onError },
  });
  const updateYear = useUpdateAcademicYear({
    mutation: { onSuccess, onError },
  });
  const createSubject = useCreateSubject({
    mutation: { onSuccess, onError },
  });
  const updateSubject = useUpdateSubject({
    mutation: { onSuccess, onError },
  });
  const updateGrades = useUpdateGradeBoundaries({
    mutation: { onSuccess, onError },
  });

  const activeSchools = schools.data ?? [];
  useEffect(() => {
    if (
      activeSchools.length > 0 &&
      !activeSchools.some((school) => school.id === schoolId)
    ) {
      setSchoolId(activeSchools[0].id);
    }
  }, [activeSchools, schoolId]);
  const currentMembership = currentUser.data?.memberships.find(
    (membership) =>
      membership.schoolId === schoolId && membership.role === "super_teacher",
  );
  const canManage =
    currentUser.data?.platformRole === "platform_admin" ||
    Boolean(currentMembership);
  const selectedSchool = activeSchools.find((school) => school.id === schoolId);
  const busy =
    assignDepartmentHod.isPending ||
    updateClass.isPending ||
    createYear.isPending ||
    updateYear.isPending ||
    createSubject.isPending ||
    updateSubject.isPending ||
    updateGrades.isPending;

  function handleSchoolChange(nextSchoolId: string) {
    setSchoolId(nextSchoolId);
    setNotice(null);
  }

  async function saveYear(
    yearId: string | null,
    input: AcademicYearInput,
  ): Promise<boolean> {
    setNotice(null);
    try {
      if (yearId) {
        await updateYear.mutateAsync({ schoolId, academicYearId: yearId, data: input });
      } else {
        await createYear.mutateAsync({ schoolId, data: input });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function saveSubject(
    subjectId: string | null,
    input: SubjectInput,
  ): Promise<boolean> {
    setNotice(null);
    try {
      if (subjectId) {
        await updateSubject.mutateAsync({ schoolId, subjectId, data: input });
      } else {
        await createSubject.mutateAsync({ schoolId, data: input });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function saveGradeBoundaries(
    boundaries: GradeBoundary[],
  ): Promise<boolean> {
    setNotice(null);
    try {
      await updateGrades.mutateAsync({
        schoolId,
        data: { boundaries },
      });
      return true;
    } catch {
      return false;
    }
  }

  function handleDepartmentHod(departmentId: string, userId: string | null) {
    if (!schoolId) return;
    setNotice(null);
    assignDepartmentHod.mutate({
      schoolId,
      departmentId,
      data: { headOfDepartmentUserId: userId },
    });
  }

  function handleClassStatus(classId: string, isActive: boolean) {
    if (!schoolId) return;
    setNotice(null);
    updateClass.mutate({ schoolId, classId, data: { isActive } });
  }

  return (
    <div className="academic-page">
      <div className="page-heading academic-page-heading">
        <div>
          <div className="eyebrow">SCHOOL ADMINISTRATION</div>
          <h1>Academic setup</h1>
          <p>Configure the structure and grading rules used by each school.</p>
        </div>
        <label className="academic-school-picker">
          <span>School workspace</span>
          <select
            value={schoolId}
            onChange={(event) => handleSchoolChange(event.target.value)}
            disabled={schools.isLoading || activeSchools.length === 0}
            aria-label="Choose a school workspace"
          >
            <option value="" disabled>
              {schools.isLoading ? "Loading schools…" : "Select a school"}
            </option>
            {activeSchools.map((school) => (
              <option key={school.id} value={school.id}>{school.name}</option>
            ))}
          </select>
        </label>
      </div>

      {schools.isError && (
        <div className="academic-notice error" role="alert">
          <AlertCircle size={16} />
          <span>School workspaces could not be loaded. Refresh and try again.</span>
          <button type="button" onClick={() => void schools.refetch()}>Retry</button>
        </div>
      )}
      {!schools.isLoading && !schools.isError && activeSchools.length === 0 && (
        <div className="academic-empty-school">
          <div className="empty-icon"><GraduationCap size={21} /></div>
          <h2>No active school workspace</h2>
          <p>Ask the platform administrator to create or reactivate a school workspace.</p>
        </div>
      )}
      {selectedSchool && (
        <>
          {notice && (
            <div className={`academic-notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
              {notice.kind === "error" ? <AlertCircle size={16} /> : <span className="academic-notice-dot" />}
              <span>{notice.message}</span>
              <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button>
            </div>
          )}
          {configuration.isLoading ? (
            <div className="academic-loading" aria-label="Loading academic configuration">
              <span /><span /><span />
            </div>
          ) : configuration.isError || !configuration.data ? (
            <div className="academic-notice error" role="alert">
              <AlertCircle size={16} />
              <span>Academic settings could not be loaded. You may not have access to this school.</span>
              <button type="button" onClick={() => void configuration.refetch()}>Retry</button>
            </div>
          ) : (
            <>
              {!canManage && (
                <div className="academic-readonly-banner">
                  Your school access is read-only. A Super Teacher can update these settings.
                </div>
              )}
              <nav className="academic-tabs" aria-label="Academic settings">
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={tab === item.id ? "active" : ""}
                    aria-current={tab === item.id ? "page" : undefined}
                    onClick={() => setTab(item.id)}
                  >
                    <item.icon size={15} />
                    {item.label}
                  </button>
                ))}
              </nav>
              <div className="academic-tab-content">
                {tab === "departments" && (
                  <DepartmentsTab
                    configuration={configuration.data}
                    canManage={Boolean(canManage)}
                    busy={busy}
                    onAssignHod={handleDepartmentHod}
                  />
                )}
                {tab === "classes" && (
                  <ClassesTab
                    configuration={configuration.data}
                    canManage={Boolean(canManage)}
                    busy={busy}
                    onToggleClass={handleClassStatus}
                  />
                )}
                {tab === "years" && (
                  <AcademicYearsTab
                    configuration={configuration.data}
                    canManage={Boolean(canManage)}
                    busy={busy}
                    onSaveYear={saveYear}
                  />
                )}
                {tab === "subjects" && (
                  <SubjectsTab
                    configuration={configuration.data}
                    canManage={Boolean(canManage)}
                    busy={busy}
                    onSaveSubject={saveSubject}
                  />
                )}
                {tab === "grading" && (
                  <GradingTab
                    configuration={configuration.data}
                    canManage={Boolean(canManage)}
                    busy={busy}
                    onSaveBoundaries={saveGradeBoundaries}
                  />
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
