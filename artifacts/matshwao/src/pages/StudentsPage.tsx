import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useLocation } from "wouter";
import {
  getGetAcademicConfigurationQueryKey, getGetSchoolsQueryKey, getGetStudentsQueryKey,
  getGetStudentHistoryQueryKey, useCreateStudent, useFindPossibleStudentMatches,
  useGetAcademicConfiguration, useGetSchools, useGetStudentHistory, useGetStudents,
  useTransferStudent, useUpdateStudent,
} from "@workspace/api-client-react";
import type {
  AcademicConfiguration, PossibleStudentMatch, StudentInput, StudentProfile,
  StudentTransferInput, StudentUpdate,
} from "@workspace/api-client-react";
import { ArrowLeft, ArrowRight, CalendarDays, ChevronRight, CircleAlert, FileText, GraduationCap, History, Plus, Search, ShieldCheck, Users } from "lucide-react";
import { Form } from "@/components/ui/form";
import type { CurrentUser } from "@workspace/api-client-react";

type Props = { current: CurrentUser };
type StudentForm = {
  studentNumber: string; fullName: string; gender: StudentInput["gender"]; dateOfBirth: string;
  guardianName: string; guardianContact: string; guardianRelationship: string;
  academicYearId: string; standardId: string; classId: string; enrolledOn: string;
};
const today = () => new Date().toISOString().slice(0, 10);
const dateLabel = (value?: string | null) => value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Not recorded";
const label = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function StudentsPage({ current }: Props) {
  const params = useParams<{ studentId?: string }>();
  return params.studentId ? <StudentProfilePage current={current} studentId={params.studentId} /> : <StudentDirectory current={current} />;
}

function useSchoolScope(current: CurrentUser) {
  const schools = useGetSchools({ status: "active" }, { query: { queryKey: getGetSchoolsQueryKey({ status: "active" }) } });
  const schoolList = current.platformRole === "platform_admin"
    ? schools.data ?? []
    : schools.data?.filter((school) => current.memberships.some((membership) => membership.schoolId === school.id)) ?? [];
  const preferredSchool = current.memberships.find((membership) => membership.role === "super_teacher")?.schoolId ?? current.memberships[0]?.schoolId ?? "";
  const [selectedSchool, setSelectedSchool] = useState("");
  const schoolId = current.platformRole === "platform_admin"
    ? selectedSchool
    : current.memberships.some((membership) => membership.schoolId === selectedSchool)
      ? selectedSchool
      : preferredSchool;
  const schoolName = schoolList.find((school) => school.id === schoolId)?.name
    ?? current.memberships.find((membership) => membership.schoolId === schoolId)?.schoolName
    ?? "";
  const canManage = current.platformRole === "platform_admin"
    || current.memberships.some((membership) => membership.schoolId === schoolId && membership.role === "super_teacher");
  const canChooseSchool = current.platformRole === "platform_admin" || schoolList.length > 1;
  return { schools, schoolList, schoolId, schoolName, canManage, canChooseSchool, setSelectedSchool };
}

function StudentDirectory({ current }: Props) {
  const { schools, schoolList, schoolId, schoolName, canManage, canChooseSchool, setSelectedSchool } = useSchoolScope(current);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const config = useGetAcademicConfiguration(schoolId, { query: { queryKey: getGetAcademicConfigurationQueryKey(schoolId), enabled: Boolean(schoolId) } });
  const args = useMemo(() => ({ schoolId, search: search.trim() || undefined, limit: 100, offset }), [schoolId, search, offset]);
  const students = useGetStudents(args, { query: { queryKey: getGetStudentsQueryKey(args), enabled: Boolean(schoolId) } });
  return <div className="student-page">
    <div className="page-heading student-heading"><div><div className="eyebrow">STUDENT RECORDS · {schoolName || "SCHOOL WORKSPACE"}</div><h1>Students</h1><p>Permanent profiles, annual enrolments, and the full school journey.</p></div>
      {canManage && <button className="button-primary" type="button" onClick={() => setCreateOpen(true)} disabled={!schoolId || config.isLoading} data-testid="button-add-student"><Plus size={16} /> Add student</button>}
    </div>
    {canChooseSchool && <label className="student-school-picker"><span>School workspace</span><select value={schoolId} onChange={(e) => { setSelectedSchool(e.target.value); setOffset(0); setNotice(""); }} data-testid="select-students-school"><option value="">Choose a school</option>{schoolList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    {!canManage && <div className="student-readonly"><ShieldCheck size={16} /> Read-only student access. Only Platform Admins and Super Teachers can manage student records.</div>}
    {notice && <div className="student-notice" role="status" data-testid="status-student-success">{notice}<button onClick={() => setNotice("")} data-testid="button-dismiss-student-notice">Dismiss</button></div>}
    <div className="student-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} placeholder="Search name or student number…" aria-label="Search students" data-testid="input-search-students" /></div><span className="toolbar-label"><Users size={15} /> {students.data?.total ?? "—"} profiles</span></div>
    {!schoolId && current.platformRole === "platform_admin" ? <div className="student-empty"><GraduationCap size={24} /><h2>Choose a school</h2><p>Select a workspace to browse its student records.</p></div>
      : schools.isError ? <div className="student-error" role="alert">School workspaces could not be loaded. <button onClick={() => schools.refetch()} data-testid="button-retry-student-schools">Try again</button></div>
      : students.isLoading ? <div className="student-list-skeleton">{[0,1,2,3,4].map((n) => <div className="student-skeleton" key={n}><i/><span/><span/></div>)}</div>
      : students.isError ? <div className="student-error" role="alert">Student records could not be loaded. <button onClick={() => students.refetch()} data-testid="button-retry-students">Try again</button></div>
      : !students.data?.items.length ? <div className="student-empty"><GraduationCap size={24} /><h2>{search ? "No students match that search" : "No student profiles yet"}</h2><p>{search ? "Try a different name or student number." : "Create a permanent profile and enrol the student in an academic year."}</p>{canManage && !search && <button className="button-primary" onClick={() => setCreateOpen(true)} data-testid="button-create-first-student"><Plus size={15}/> Add first student</button>}</div>
      : <><div className="student-table-wrap"><table className="student-table"><thead><tr><th>Student</th><th>Current year</th><th>Standard / class</th><th>Record status</th><th>Enrolled</th><th /></tr></thead><tbody>{students.data.items.map(({ student, currentEnrollment }) => <tr key={student.id} data-testid={`row-student-${student.id}`}><td><Link href={`/students/${student.id}`} className="student-name-link" data-testid={`link-student-${student.id}`}><b>{student.fullName}</b><small>{student.studentNumber}</small></Link></td><td>{currentEnrollment?.academicYearName ?? <span className="muted-text">No current enrolment</span>}</td><td>{currentEnrollment ? `${currentEnrollment.standardNumber} · ${currentEnrollment.classCode}` : "—"}</td><td><span className={`student-status student-status-${student.status}`}>{label(student.status)}</span></td><td>{currentEnrollment ? dateLabel(currentEnrollment.enrolledOn) : "—"}</td><td><Link href={`/students/${student.id}`} className="student-open" aria-label={`Open ${student.fullName}`} data-testid={`button-open-student-${student.id}`}><ChevronRight size={17}/></Link></td></tr>)}</tbody></table></div>{students.data.total > 100 && <div className="student-pagination"><span>Showing {offset + 1}–{Math.min(offset + 100, students.data.total)} of {students.data.total}</span><div><button className="button-secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 100))} data-testid="button-students-previous">Previous</button><button className="button-secondary" disabled={offset + 100 >= students.data.total} onClick={() => setOffset(offset + 100)} data-testid="button-students-next">Next</button></div></div>}</>}
    {createOpen && config.data && <CreateStudentDialog schoolId={schoolId} config={config.data} onClose={() => setCreateOpen(false)} onCreated={(name) => { setCreateOpen(false); setNotice(`${name} profile and initial enrolment created.`); void students.refetch(); }} />}
    {config.isError && schoolId && <div className="student-error" role="alert">Academic years, standards and classes could not be loaded. <button onClick={() => config.refetch()} data-testid="button-retry-student-config">Retry</button></div>}
  </div>;
}

function CreateStudentDialog({ schoolId, config, onClose, onCreated }: { schoolId: string; config: AcademicConfiguration; onClose: () => void; onCreated: (name: string) => void }) {
  const cache = useQueryClient();
  const activeYear = config.academicYears.find((year) => year.status === "active");
  const form = useForm<StudentForm>({ defaultValues: { studentNumber: "", fullName: "", gender: "not_specified", dateOfBirth: "", guardianName: "", guardianContact: "", guardianRelationship: "", academicYearId: activeYear?.id ?? "", standardId: "", classId: "", enrolledOn: activeYear?.startsOn ?? today() } });
  const [matches, setMatches] = useState<PossibleStudentMatch[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [matchError, setMatchError] = useState("");
  const match = useFindPossibleStudentMatches();
  const create = useCreateStudent({ mutation: { onSuccess: (history) => {
    cache.invalidateQueries({ queryKey: getGetStudentsQueryKey({ schoolId, limit: 100, offset: 0 }) });
    cache.invalidateQueries({ queryKey: getGetStudentHistoryQueryKey(schoolId, history.student.id) });
    onCreated(history.student.fullName);
  } } });
  const standard = config.standards.find((item) => item.id === form.watch("standardId"));
  const classes = standard?.classes.filter((item) => item.isActive) ?? [];
  const years = config.academicYears.filter((year) => year.status === "active");
  const selectedYear = years.find((year) => year.id === form.watch("academicYearId"));
  async function submit(values: StudentForm) {
    setMatchError("");
    if (!confirmed) {
      try {
        const found = await match.mutateAsync({ schoolId, data: { fullName: values.fullName.trim(), studentNumber: values.studentNumber || null, dateOfBirth: values.dateOfBirth || null } });
        setMatches(found);
        if (found.length) return;
      } catch { setMatchError("Possible matches could not be checked. Retry before creating a record."); return; }
    }
    const input: StudentInput = { studentNumber: values.studentNumber.trim() || null, fullName: values.fullName.trim(), gender: values.gender, dateOfBirth: values.dateOfBirth || null, guardianName: values.guardianName.trim() || null, guardianContact: values.guardianContact.trim() || null, guardianRelationship: values.guardianRelationship.trim() || null, academicYearId: values.academicYearId, standardId: values.standardId, classId: values.classId, enrolledOn: values.enrolledOn, confirmedPossibleDuplicate: confirmed || undefined };
    create.mutate({ schoolId, data: input });
  }
  return <div className="student-modal-backdrop"><section className="student-modal" role="dialog" aria-modal="true" aria-labelledby="create-student-title"><header><div><span className="eyebrow">PERMANENT RECORD</span><h2 id="create-student-title">{matches?.length && !confirmed ? "Review possible matches" : "Create student profile"}</h2><p>{matches?.length && !confirmed ? "Check these records before deciding to continue." : "Identity stays with the student; enrolment records this year's placement."}</p></div><button className="icon-button" onClick={onClose} aria-label="Close" data-testid="button-close-create-student">×</button></header>
    {matches !== null && !confirmed ? <div className="duplicate-review">
      {matches.length > 0 ? <div className="duplicate-match-list"><div className="duplicate-warning"><CircleAlert size={17}/> Similar student records need review</div>{matches.map((item) => <article className="duplicate-match" key={item.id} data-testid={`duplicate-match-${item.id}`}><div><b>{item.fullName}</b><small>{item.studentNumber} · DOB {dateLabel(item.dateOfBirth)}</small></div><span>{item.similarity}% match</span><p>{item.reasons.join(" · ")} · {label(item.status)}</p></article>)}</div> : <div className="duplicate-clear"><ShieldCheck size={18}/><span><b>No possible duplicates found</b><small>We checked the name, student number, and date of birth against this school's records.</small></span></div>}
      <div className="form-actions"><button className="button-secondary" onClick={() => { setMatches(null); setConfirmed(false); }} data-testid="button-review-again">Return to details</button><button className="button-primary" onClick={() => setConfirmed(true)} data-testid="button-confirm-duplicate">{matches.length ? "Continue with new profile" : "Continue to create"} <ArrowRight size={15}/></button></div></div>
      : <Form {...form}><form className="student-form" onSubmit={form.handleSubmit(submit)}>
        <div className="form-section-title">Student identity</div><div className="student-form-grid">
          <label>Full name<input required minLength={2} maxLength={160} {...form.register("fullName")} data-testid="input-student-full-name"/></label>
          <label>Student number <span className="optional-label">Optional</span><input maxLength={40} {...form.register("studentNumber")} data-testid="input-student-number"/></label>
          <label>Gender<select {...form.register("gender")} data-testid="select-student-gender"><option value="not_specified">Not specified</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
          <label>Date of birth <span className="optional-label">Optional</span><input type="date" {...form.register("dateOfBirth")} data-testid="input-student-dob"/></label>
          <label>Guardian name<input {...form.register("guardianName")} data-testid="input-student-guardian"/></label>
          <label>Guardian contact<input {...form.register("guardianContact")} data-testid="input-student-guardian-contact"/></label>
          <label>Relationship<input {...form.register("guardianRelationship")} data-testid="input-student-guardian-relationship"/></label>
        </div>
        <div className="form-section-title">Initial annual enrolment</div><div className="student-form-grid">
           <label>Academic year<select required {...form.register("academicYearId", { onChange: (event) => { const year = years.find((item) => item.id === event.target.value); if (year) form.setValue("enrolledOn", year.startsOn, { shouldValidate: true }); } })} data-testid="select-student-year"><option value="">Select year</option>{years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}</select></label>
          <label>Standard<select required {...form.register("standardId", { onChange: () => form.setValue("classId", "") })} data-testid="select-student-standard"><option value="">Select standard</option>{config.standards.map((item) => <option key={item.id} value={item.id}>Standard {item.number} · {item.departmentName}</option>)}</select></label>
          <label>Class<select required {...form.register("classId")} data-testid="select-student-class"><option value="">Select class</option>{classes.map((item) => <option key={item.id} value={item.id}>{item.code}</option>)}</select></label>
           <label>Enrolled on<input required type="date" min={selectedYear?.startsOn} max={selectedYear?.endsOn} {...form.register("enrolledOn")} data-testid="input-student-enrolled-on"/></label>
        </div>
        {(matchError || create.isError) && <p className="form-error" role="alert" data-testid="error-create-student">{matchError || "Student profile could not be created. Review the details and try again."}</p>}
        <div className="form-actions"><button type="button" className="button-secondary" onClick={onClose} data-testid="button-cancel-create-student">Cancel</button><button className="button-primary" disabled={match.isPending || create.isPending || !years.length} type="submit" data-testid="button-submit-create-student">{match.isPending ? "Checking records…" : create.isPending ? "Creating…" : "Review & create"} <ArrowRight size={15}/></button></div>
      </form></Form>}
    </section></div>;
}

function StudentProfilePage({ current, studentId }: Props & { studentId: string }) {
  const { schoolId, schoolName, schools, schoolList, canManage, canChooseSchool, setSelectedSchool } = useSchoolScope(current);
  const [, setLocation] = useLocation();
  const history = useGetStudentHistory(schoolId, studentId, { query: { queryKey: getGetStudentHistoryQueryKey(schoolId, studentId), enabled: Boolean(schoolId && studentId) } });
  const config = useGetAcademicConfiguration(schoolId, { query: { queryKey: getGetAcademicConfigurationQueryKey(schoolId), enabled: Boolean(schoolId) } });
  const cache = useQueryClient();
  const [editing, setEditing] = useState(false); const [transferring, setTransferring] = useState(false); const [notice, setNotice] = useState("");
  const update = useUpdateStudent({ mutation: { onSuccess: () => { cache.invalidateQueries({ queryKey: getGetStudentHistoryQueryKey(schoolId, studentId) }); cache.invalidateQueries({ queryKey: getGetStudentsQueryKey() }); setEditing(false); setNotice("Student profile updated."); } } });
  const transfer = useTransferStudent({ mutation: { onSuccess: () => { cache.invalidateQueries({ queryKey: getGetStudentHistoryQueryKey(schoolId, studentId) }); cache.invalidateQueries({ queryKey: getGetStudentsQueryKey() }); setTransferring(false); setNotice("Class transfer recorded."); } } });
  const student = history.data?.student;
   if (canChooseSchool && !schoolId) return <div className="student-page"><PageBack/><label className="student-school-picker">School workspace<select value="" onChange={(e) => setSelectedSchool(e.target.value)} data-testid="select-profile-school"><option value="">Choose a school</option>{schoolList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label></div>;
  return <div className="student-page"><PageBack/>
     {canChooseSchool && <label className="student-school-picker"><span>School workspace</span><select value={schoolId} onChange={(e) => setSelectedSchool(e.target.value)} data-testid="select-profile-school"><option value="">Choose a school</option>{schoolList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    {notice && <div className="student-notice" role="status" data-testid="status-profile-feedback">{notice}<button onClick={() => setNotice("")} data-testid="button-dismiss-profile-feedback">Dismiss</button></div>}
    {history.isLoading ? <div className="student-list-skeleton"><div className="student-skeleton"/><div className="student-skeleton"/><div className="student-skeleton"/></div>
      : history.isError || !history.data ? <div className="student-error" role="alert">This student record could not be loaded. <button onClick={() => history.refetch()} data-testid="button-retry-student-history">Retry</button></div>
      : <>
         <section className="profile-hero"><div className="profile-monogram">{student?.fullName.split(/\s+/).map((x) => x[0]).slice(0,2).join("").toUpperCase()}</div><div className="profile-hero-copy"><span className="eyebrow">{schoolName} · STUDENT PROFILE</span><h1 data-testid="text-student-profile-name">{student?.fullName}</h1><p><span className="student-number">{student?.studentNumber}</span><span className={`student-status student-status-${student?.status}`}>{label(student?.status ?? "")}</span></p></div><div className="profile-actions">{canManage && <><button className="button-secondary" onClick={() => setEditing(true)} data-testid="button-edit-student">Edit profile</button><button className="button-primary" disabled={student?.status !== "active" || !history.data.enrollments.some((e) => e.status === "active")} onClick={() => setTransferring(true)} data-testid="button-transfer-student">Record transfer</button></>}</div></section>
        {!canManage && <div className="student-readonly"><ShieldCheck size={16}/> You have read-only access to student records.</div>}
         <div className="profile-facts"><Fact label="Date of birth" value={dateLabel(student?.dateOfBirth)}/><Fact label="Gender" value={label(student?.gender ?? "")}/><Fact label="Guardian" value={student?.guardianName || "Not recorded"}/><Fact label="Guardian contact" value={student?.guardianContact || "Not recorded"}/><Fact label="Relationship" value={student?.guardianRelationship || "Not recorded"}/><Fact label="Profile created" value={dateLabel(student?.createdAt)}/></div>
        <section className="history-section"><div className="section-head"><div><span className="eyebrow">SCHOOL JOURNEY</span><h2>Enrolment & class history</h2></div><span className="history-count"><History size={14}/>{history.data.enrollments.length} enrolments · {history.data.transfers.length} transfers</span></div>
          {!history.data.enrollments.length && <div className="student-empty compact"><CalendarDays size={20}/><p>No enrolment history recorded.</p></div>}
          <div className="journey-list">{history.data.enrollments.map((e) => <article className="journey-row" key={e.id} data-testid={`enrollment-${e.id}`}><span className="journey-marker"/><div><div className="journey-title"><b>{e.academicYearName}</b><span className={`student-status student-status-${e.status}`}>{label(e.status)}</span></div><p>Standard {e.standardNumber} · Class {e.classCode}<span> / {label(e.progression)}</span></p><small>Enrolled {dateLabel(e.enrolledOn)} · {dateLabel(e.startsOn)} – {dateLabel(e.endsOn)}</small>{e.notes && <small>{e.notes}</small>}</div></article>)}
          {history.data.transfers.map((t) => <article className="journey-row transfer-row" key={t.id} data-testid={`transfer-history-${t.id}`}><span className="journey-marker transfer-marker"/><div><div className="journey-title"><b>Class transfer · {t.academicYearName}</b><time>{dateLabel(t.effectiveOn)}</time></div><p>Standard {t.previousStandardNumber} · {t.previousClassCode} <ChevronRight size={13}/> Standard {t.newStandardNumber} · {t.newClassCode}</p><small>{t.reason || "No reason provided"} · recorded by {t.changedByName}</small></div></article>)}</div>
        </section>
        <section className="history-section results-section"><div className="section-head"><div><span className="eyebrow">RECORDED RESULTS</span><h2>Previous exam results</h2></div><span className="history-count"><FileText size={14}/>{history.data.examinationResults.length} results</span></div>
          {!history.data.examinationResults.length ? <div className="student-empty compact"><FileText size={20}/><p>No exam results recorded for this student.</p></div> : <div className="results-table-wrap"><table className="student-table"><thead><tr><th>Examination / year</th><th>Subject</th><th>Marks</th><th>Grade</th><th>Recorded</th></tr></thead><tbody>{history.data.examinationResults.map((r) => <tr key={r.id} data-testid={`exam-result-${r.id}`}><td><b>{r.examinationName}</b><small>{r.academicYearName}</small></td><td>{r.subjectName}</td><td>{r.marksAwarded}{r.maximumMarks ? ` / ${r.maximumMarks}` : ""}</td><td><span className="grade-mark">{r.grade ?? "—"}</span></td><td>{dateLabel(r.recordedAt)}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
    {editing && student && <EditStudentDialog student={student} pending={update.isPending} error={update.isError} onClose={() => setEditing(false)} onSubmit={(data) => update.mutate({ schoolId, studentId, data })}/>}
    {transferring && history.data && config.data && <TransferDialog enrollments={history.data.enrollments} config={config.data} pending={transfer.isPending} error={transfer.isError} onClose={() => setTransferring(false)} onSubmit={(data) => transfer.mutate({ schoolId, studentId, data })}/>}
  </div>;
}

function PageBack() { return <Link className="student-back" href="/students" data-testid="link-back-students"><ArrowLeft size={15}/> All students</Link>; }
function Fact({ label: title, value }: { label: string; value: string }) { return <div className="profile-fact"><small>{title}</small><b>{value}</b></div>; }
function EditStudentDialog({ student, pending, error, onClose, onSubmit }: { student: StudentProfile; pending: boolean; error: boolean; onClose: () => void; onSubmit: (data: StudentUpdate) => void }) {
  const form = useForm<StudentUpdate>({ defaultValues: { fullName: student.fullName, gender: student.gender, dateOfBirth: student.dateOfBirth ?? "", guardianName: student.guardianName ?? "", guardianContact: student.guardianContact ?? "", guardianRelationship: student.guardianRelationship ?? "", status: student.status === "inactive" ? "inactive" : "active" } });
  return <div className="student-modal-backdrop"><section className="student-modal" role="dialog" aria-modal="true"><header><div><span className="eyebrow">IDENTITY DETAILS</span><h2>Edit student profile</h2><p>Student number is permanent and cannot be changed.</p></div><button className="icon-button" onClick={onClose} aria-label="Close" data-testid="button-close-edit-student">×</button></header><Form {...form}><form className="student-form" onSubmit={form.handleSubmit((v) => onSubmit({ ...v, dateOfBirth: v.dateOfBirth || null, guardianName: v.guardianName || null, guardianContact: v.guardianContact || null, guardianRelationship: v.guardianRelationship || null }))}><div className="student-form-grid">
    <label>Full name<input required minLength={2} {...form.register("fullName")} data-testid="input-edit-student-name"/></label><label>Gender<select {...form.register("gender")} data-testid="select-edit-student-gender"><option value="not_specified">Not specified</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label><label>Date of birth<input type="date" {...form.register("dateOfBirth")} data-testid="input-edit-student-dob"/></label><label>Guardian name<input {...form.register("guardianName")} data-testid="input-edit-student-guardian"/></label><label>Guardian contact<input {...form.register("guardianContact")} data-testid="input-edit-student-contact"/></label><label>Relationship<input {...form.register("guardianRelationship")} data-testid="input-edit-student-relationship"/></label><label>Profile status<select {...form.register("status")} data-testid="select-edit-student-status"><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
    </div>{error && <p className="form-error" role="alert">Profile could not be updated.</p>}<div className="form-actions"><button type="button" className="button-secondary" onClick={onClose} data-testid="button-cancel-edit-student">Cancel</button><button className="button-primary" disabled={pending} data-testid="button-save-student">{pending ? "Saving…" : "Save profile"} <ArrowRight size={15}/></button></div></form></Form></section></div>;
}
function TransferDialog({ enrollments, config, pending, error, onClose, onSubmit }: { enrollments: Array<{ academicYearId: string; standardId: string; standardNumber: number; classId: string; classCode: string; status: string }>; config: AcademicConfiguration; pending: boolean; error: boolean; onClose: () => void; onSubmit: (data: StudentTransferInput) => void }) {
  const current = enrollments.find((e) => e.status === "active");
  const transferYear = config.academicYears.find((year) => year.id === current?.academicYearId);
  const form = useForm<StudentTransferInput>({ defaultValues: { academicYearId: current?.academicYearId ?? "", classId: "", effectiveOn: transferYear?.startsOn ?? today(), reason: "" } });
  const std = config.standards.find((s) => s.id === current?.standardId);
   return <div className="student-modal-backdrop"><section className="student-modal" role="dialog" aria-modal="true"><header><div><span className="eyebrow">SAME-STANDARD MOVE</span><h2>Record class transfer</h2><p>Move within Standard {current?.standardNumber}. Standard changes belong in annual progression.</p></div><button className="icon-button" onClick={onClose} aria-label="Close" data-testid="button-close-transfer">×</button></header>{!current ? <p>No active enrolment is available for transfer.</p> : <Form {...form}><form className="student-form" onSubmit={form.handleSubmit(onSubmit)}><div className="transfer-from">Current placement <b>Standard {current.standardNumber} · Class {current.classCode}</b></div><div className="student-form-grid"><label>Academic year<select required {...form.register("academicYearId")} data-testid="select-transfer-year"><option value={current.academicYearId}>{transferYear?.name ?? "Current year"}</option></select></label><label>New class<select required {...form.register("classId")} data-testid="select-transfer-class"><option value="">Select class</option>{std?.classes.filter((c) => c.isActive && c.id !== current.classId).map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}</select></label><label>Effective on<input type="date" required min={transferYear?.startsOn} max={transferYear?.endsOn} {...form.register("effectiveOn")} data-testid="input-transfer-date"/></label><label className="form-wide">Reason<input maxLength={500} {...form.register("reason")} data-testid="input-transfer-reason"/></label></div>{error && <p className="form-error" role="alert">Transfer could not be recorded.</p>}<div className="form-actions"><button type="button" className="button-secondary" onClick={onClose} data-testid="button-cancel-transfer">Cancel</button><button className="button-primary" disabled={pending} data-testid="button-submit-transfer">{pending ? "Recording…" : "Record transfer"} <ArrowRight size={15}/></button></div></form></Form>}</section></div>;
}
