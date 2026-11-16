import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAcademicConfigurationQueryKey, getGetPromotionPreviewQueryKey, getGetStudentsQueryKey, getGetSchoolsQueryKey,
  getGetStudentHistoryQueryKey,
  useConfirmStudentPromotion, useGetAcademicConfiguration, useGetPromotionPreview, useGetSchools,
} from "@workspace/api-client-react";
import type { PromotionAction, PromotionDecision } from "@workspace/api-client-react";
import { ArrowRight, Check, GraduationCap, ShieldCheck, Users } from "lucide-react";
import type { CurrentUser } from "@workspace/api-client-react";
import { Form } from "@/components/ui/form";

type DecisionValue = "" | PromotionAction;
type Props = { current: CurrentUser };
export default function PromotionsPage({ current }: Props) {
  const schools = useGetSchools({ status: "active" }, { query: { queryKey: getGetSchoolsQueryKey({ status: "active" }) } });
  const [selectedSchool, setSelectedSchool] = useState("");
  const admin = current.platformRole === "platform_admin";
  const schoolOptions = admin
    ? schools.data ?? []
    : schools.data?.filter((school) => current.memberships.some((membership) => membership.schoolId === school.id)) ?? [];
  const preferredSchool = current.memberships.find((membership) => membership.role === "super_teacher")?.schoolId ?? current.memberships[0]?.schoolId ?? "";
  const schoolId = admin ? selectedSchool : current.memberships.some((membership) => membership.schoolId === selectedSchool) ? selectedSchool : preferredSchool;
  const schoolName = schoolOptions.find((school) => school.id === schoolId)?.name ?? current.memberships.find((membership) => membership.schoolId === schoolId)?.schoolName ?? "";
  const canManage = admin || current.memberships.some((membership) => membership.schoolId === schoolId && membership.role === "super_teacher");
  const canChooseSchool = admin || schoolOptions.length > 1;
  const [sourceYear, setSourceYear] = useState("");
  const [targetYear, setTargetYear] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const config = useGetAcademicConfiguration(schoolId, { query: { queryKey: getGetAcademicConfigurationQueryKey(schoolId), enabled: Boolean(schoolId) } });
  const previewParams = useMemo(() => ({ schoolId, sourceAcademicYearId: sourceYear, targetAcademicYearId: targetYear }), [schoolId, sourceYear, targetYear]);
  const previewEnabled = Boolean(schoolId && sourceYear && targetYear && sourceYear !== targetYear && canManage);
  const preview = useGetPromotionPreview(previewParams, { query: { queryKey: getGetPromotionPreviewQueryKey(previewParams), enabled: previewEnabled } });
  const queryClient = useQueryClient();
  const [decisions, setDecisions] = useState<Record<string, { action: DecisionValue; classId: string }>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const form = useForm({ defaultValues: { confirmation: "" } });
  const confirm = useConfirmStudentPromotion({ mutation: { onSuccess: (result) => {
    queryClient.invalidateQueries({ queryKey: getGetPromotionPreviewQueryKey(previewParams) });
    queryClient.invalidateQueries({ queryKey: getGetStudentsQueryKey() });
    for (const item of result.results) {
      queryClient.invalidateQueries({ queryKey: getGetStudentHistoryQueryKey(schoolId, item.studentId) });
    }
    setFeedback(`${result.processedCount} students processed · ${result.enrolledCount} enrolled · ${result.completedCount} completed · ${result.withdrawnCount} withdrawn · ${result.transferredOutCount} transferred out.`);
    setConfirmOpen(false);
    setSelected({});
    setDecisions({});
  } } });
  const years = config.data?.academicYears ?? [];
  const students = preview.data?.students ?? [];
  const selectedStudents = students.filter((student) => selected[student.student.id]);
  const selectedCount = selectedStudents.length;
  const allDecided = selectedCount > 0 && selectedStudents.every((student) => {
    const decision = decisions[student.student.id] ?? { action: "" as DecisionValue, classId: "" };
    return decision.action && (!["promote", "repeat"].includes(decision.action) || Boolean(decision.classId));
  });
  function selectAll() {
    setSelected(Object.fromEntries(students.map((student) => [student.student.id, true])));
  }
  function clearSelection() {
    setSelected({});
  }
  function chooseAction(id: string, action: DecisionValue) { setDecisions((old) => ({ ...old, [id]: { action, classId: "" } })); }
  function targetOptions(studentId: string, action: DecisionValue) {
    const student = students.find((item) => item.student.id === studentId);
    if (!student) return [];
    if (action === "repeat") return (config.data?.standards.find((s) => s.id === student.enrollment.standardId)?.classes ?? []).filter((c) => c.isActive).map((c) => ({ id: c.id, standardNumber: student.enrollment.standardNumber, code: c.code }));
    return student.availableClasses;
  }
  function submit() {
    if (!preview.data || !allDecided) return;
    const payload: PromotionDecision[] = selectedStudents.map(({ student }) => {
      const choice = decisions[student.id];
      return { studentId: student.id, action: choice.action as PromotionAction, targetClassId: ["promote", "repeat"].includes(choice.action) ? choice.classId : null };
    });
    confirm.mutate({ schoolId, data: { sourceAcademicYearId: sourceYear, targetAcademicYearId: targetYear, decisions: payload } });
  }
  return <div className="promotion-page">
    <div className="page-heading"><div><div className="eyebrow">ANNUAL PROGRESSION · {schoolName || "SCHOOL WORKSPACE"}</div><h1>Student progression</h1><p>Review each student's next step. Nothing is applied until you confirm the full batch.</p></div></div>
    {canChooseSchool && <label className="student-school-picker"><span>School workspace</span><select value={schoolId} onChange={(e) => { setSelectedSchool(e.target.value); setSourceYear(""); setTargetYear(""); setDecisions({}); setSelected({}); }} data-testid="select-promotion-school"><option value="">Choose a school</option>{schoolOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    {!canManage && <div className="student-readonly"><ShieldCheck size={16}/> Progression is read-only for your role. A Platform Admin or Super Teacher can run annual progression.</div>}
    {feedback && <div className="student-notice" role="status" data-testid="status-promotion-feedback"><Check size={15}/>{feedback}<button onClick={() => setFeedback("")} data-testid="button-dismiss-promotion-feedback">Dismiss</button></div>}
    {schools.isError && admin && <div className="student-error" role="alert">Schools could not be loaded. <button onClick={() => schools.refetch()} data-testid="button-retry-promotion-schools">Retry</button></div>}
    {config.isError && schoolId && <div className="student-error" role="alert">Academic configuration could not be loaded. <button onClick={() => config.refetch()} data-testid="button-retry-promotion-config">Retry</button></div>}
    {schoolId && <section className="progression-setup"><div className="progression-step"><span>01</span><div><b>Choose the years</b><small>Source year first, then its later destination.</small></div></div>
      <label>From academic year<select value={sourceYear} onChange={(e) => { setSourceYear(e.target.value); setTargetYear(""); setDecisions({}); setSelected({}); }} disabled={!canManage || config.isLoading} data-testid="select-source-year"><option value="">Select source year</option>{years.map((y) => <option key={y.id} value={y.id}>{y.name} · {y.status}</option>)}</select></label>
      <div className="year-arrow"><ArrowRight size={16}/></div>
      <label>To academic year<select value={targetYear} onChange={(e) => { setTargetYear(e.target.value); setDecisions({}); setSelected({}); }} disabled={!canManage || !sourceYear} data-testid="select-target-year"><option value="">Select later year</option>{years.filter((y) => y.id !== sourceYear && (!sourceYear || y.startsOn > (years.find((item) => item.id === sourceYear)?.startsOn ?? ""))).map((y) => <option key={y.id} value={y.id}>{y.name} · {y.status}</option>)}</select></label>
    </section>}
    {!schoolId && admin && !schools.isLoading && <div className="student-empty"><GraduationCap size={24}/><h2>Choose a school to begin</h2><p>Progression previews and decisions are scoped to one school.</p></div>}
    {schools.isLoading && admin && <div className="student-list-skeleton"><div className="student-skeleton"/></div>}
    {previewEnabled && <>{preview.isLoading ? <div className="student-list-skeleton">{[0,1,2].map((i) => <div className="student-skeleton" key={i}/>)}</div>
      : preview.isError ? <div className="student-error" role="alert">Eligible students could not be previewed. <button onClick={() => preview.refetch()} data-testid="button-retry-promotion-preview">Retry preview</button></div>
      : preview.data && <section className="promotion-preview">
        <div className="promotion-summary"><div><span className="eyebrow">REVIEW BEFORE APPLYING</span><h2>{preview.data.sourceAcademicYearName} <ArrowRight size={18}/> {preview.data.targetAcademicYearName}</h2><p>Suggested outcomes are guidance only. Choose an outcome and placement for every student.</p></div><div className="promotion-totals"><b>{students.length}</b><span>eligible students</span><small>{preview.data.alreadyEnrolledCount} already in destination year</small></div></div>
        {!students.length ? <div className="student-empty"><Users size={23}/><h2>No eligible students</h2><p>There are no active enrolments to include from this source year.</p></div>
          : <Form {...form}><div className="progression-selection-tools"><span>{selectedCount} of {students.length} students selected</span><div><button type="button" className="button-secondary" onClick={selectAll} data-testid="button-select-all-progression">Select all</button><button type="button" className="button-secondary" onClick={clearSelection} disabled={!selectedCount} data-testid="button-clear-progression-selection">Clear selection</button></div></div><div className="promotion-table-wrap"><table className="promotion-table"><thead><tr><th><input type="checkbox" aria-label="Select all eligible students" checked={students.length > 0 && selectedCount === students.length} onChange={(event) => event.target.checked ? selectAll() : clearSelection()} data-testid="checkbox-select-all-progression" /></th><th>Student</th><th>Current placement</th><th>Suggested</th><th>Outcome</th><th>Destination class</th></tr></thead><tbody>{students.map((item) => {
            const decision = decisions[item.student.id] ?? { action: "", classId: "" };
            const options = targetOptions(item.student.id, decision.action);
             const isSelected = Boolean(selected[item.student.id]);
             return <tr key={item.student.id} data-testid={`promotion-student-${item.student.id}`}><td><input type="checkbox" checked={isSelected} onChange={(event) => setSelected((old) => ({ ...old, [item.student.id]: event.target.checked }))} aria-label={`Select ${item.student.fullName}`} data-testid={`checkbox-promotion-${item.student.id}`} /></td><td><b>{item.student.fullName}</b><small>{item.student.studentNumber}</small></td><td>Standard {item.enrollment.standardNumber} · {item.enrollment.classCode}</td><td><span className="suggestion-tag">{item.suggestedOutcome === "complete" ? "Complete" : `Standard ${item.targetStandardNumber}`}</span></td><td><select value={decision.action} disabled={!canManage || !isSelected} onChange={(e) => chooseAction(item.student.id, e.target.value as DecisionValue)} aria-label={`Outcome for ${item.student.fullName}`} data-testid={`select-outcome-${item.student.id}`}><option value="">Choose outcome</option>{item.enrollment.standardNumber < 7 && <option value="promote">Promote</option>}<option value="repeat">Repeat</option><option value="withdraw">Withdraw</option><option value="transfer_out">Transfer out</option>{item.enrollment.standardNumber === 7 && <option value="complete">Complete</option>}</select></td><td>{["promote", "repeat"].includes(decision.action) ? <select value={decision.classId} disabled={!canManage || !isSelected || !options.length} onChange={(e) => setDecisions((old) => ({ ...old, [item.student.id]: { ...old[item.student.id], classId: e.target.value } }))} aria-label={`Class placement for ${item.student.fullName}`} data-testid={`select-target-class-${item.student.id}`}><option value="">Choose class</option>{options.map((c) => <option key={c.id} value={c.id}>Standard {c.standardNumber} · {c.code}</option>)}</select> : <span className="table-muted">{decision.action ? "No class required" : isSelected ? "Select outcome first" : "Select student first"}</span>}</td></tr>;
          })}</tbody></table></div>
          {confirm.isError && <div className="student-error" role="alert" data-testid="error-confirm-promotion">Batch could not be applied. Review your choices and try again.</div>}
           <div className="promotion-footer"><span>{selectedCount} selected{!allDecided && selectedCount > 0 ? " · choose an outcome and any required class for each" : selectedCount === 0 ? " · select all or choose specific students" : ""}</span><button className="button-primary" disabled={!canManage || !allDecided || confirm.isPending} onClick={() => setConfirmOpen(true)} data-testid="button-review-promotion-batch">Review batch <ArrowRight size={15}/></button></div>
        </Form>}
      </section>}
    </>}
    {confirmOpen && <div className="student-modal-backdrop"><section className="student-modal batch-confirm" role="dialog" aria-modal="true" aria-labelledby="promotion-confirm-title"><header><div><span className="eyebrow">FINAL REVIEW</span><h2 id="promotion-confirm-title">Apply this progression batch?</h2><p>This will record {selectedCount} explicit student outcomes for {preview.data?.targetAcademicYearName}. Progress is not based on marks.</p></div></header><div className="batch-confirm-detail"><b>{selectedCount} student decisions</b><small>Only selected students will be changed. New annual enrolments will be created where appropriate.</small></div><div className="form-actions"><button className="button-secondary" onClick={() => setConfirmOpen(false)} data-testid="button-cancel-promotion-confirm">Go back</button><button className="button-primary" disabled={confirm.isPending} onClick={submit} data-testid="button-confirm-promotion-batch">{confirm.isPending ? "Applying…" : "Confirm batch"} <Check size={15}/></button></div></section></div>}
  </div>;
}
