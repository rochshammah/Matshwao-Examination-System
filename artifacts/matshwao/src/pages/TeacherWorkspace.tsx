import { Link } from "wouter";
import { getGetTeacherDashboardQueryKey, useGetTeacherDashboard } from "@workspace/api-client-react";
import { ArrowRight, Bell, CalendarClock, ClipboardCheck, Pencil } from "lucide-react";
import { PhaseBadge, ProgressBar, formatWhen } from "./examinationUi";

/** The teacher's landing view: only their allocated examinations and classes. */
export default function TeacherWorkspace({ schoolId }: { schoolId: string }) {
  const query = useGetTeacherDashboard(schoolId, { query: { queryKey: getGetTeacherDashboardQueryKey(schoolId), refetchInterval: 60_000 } });
  const data = query.data;
  const classCount = data?.examinations.reduce((sum, e) => sum + e.classes.length, 0) ?? 0;
  const outstanding = data?.examinations.reduce((sum, e) => sum + e.classes.reduce((s, c) => s + c.outstandingMarks, 0), 0) ?? 0;
  return <div className="exam-page" data-testid="teacher-workspace">
    <div className="page-heading"><div><div className="eyebrow">MARKS ENTRY</div><h1>My examinations</h1><p>The classes you are allocated to, when you can enter marks, and what is still outstanding.</p></div></div>
    {query.isLoading ? <div className="exam-grid">{[0, 1].map((i) => <div className="surface exam-card skeleton" key={i} style={{ minHeight: 160 }} />)}</div>
      : query.isError || !data ? <div className="error-notice" role="alert"><span>We could not load your examinations.</span><button onClick={() => query.refetch()}>Try again</button></div>
      : <>
        <div className="exam-summary">
          <div className="surface"><b data-testid="count-teacher-exams">{data.examinations.length}</b><span>Examinations</span></div>
          <div className="surface"><b>{classCount}</b><span>My classes</span></div>
          <div className="surface"><b data-testid="count-outstanding">{outstanding}</b><span>Marks outstanding</span></div>
          <div className="surface"><b>{data.unreadNotificationCount}</b><span>Unread examination notices</span></div>
        </div>
        {data.examinations.length === 0 ? <div className="student-empty"><CalendarClock size={24} /><h2>No examinations allocated to you</h2><p>When a Super Teacher allocates you to a class for an examination, it will appear here.</p></div>
          : data.examinations.map((exam) => <section key={exam.examinationId} className="surface exam-window" data-testid={`teacher-exam-${exam.examinationId}`}>
            <div className="section-head"><div><span className="eyebrow">{exam.academicYearName.toUpperCase()}</span><h2>{exam.name}</h2></div><PhaseBadge phase={exam.phase} /></div>
            <div className="exam-window-grid">
              <div><small>Mark entry opens</small><b>{formatWhen(exam.markEntryOpensAt, exam.timezone)}</b></div>
              <div><small>Mark entry closes</small><b>{formatWhen(exam.markEntryClosesAt, exam.timezone)}</b></div>
              <div><small>Overall progress</small><ProgressBar {...exam.progress} /></div>
            </div>
            {!exam.canEnterMarks && <p className="exam-hint">{exam.phase === "upcoming" ? "Mark entry has not opened yet. You can look at your classes but not enter marks." : exam.phase === "closed" ? "Mark entry is closed. Ask a Super Teacher if marks still need to be entered." : "This examination is not open for mark entry."}</p>}
            <div className="teacher-classes">{exam.classes.map((cls) => <article key={cls.classId} className="teacher-class" data-testid={`teacher-class-${cls.label.replace(/\s/g, "-")}`}>
              <div className="teacher-class-top"><div><h3>{cls.label}</h3><small className="table-muted">{cls.studentCount} students · {cls.completedSubjects}/{cls.totalSubjects} subjects complete · {cls.outstandingMarks} marks outstanding</small></div>
                <Link href={`/examinations/${exam.examinationId}/classes/${cls.classId}/marks?school=${schoolId}`} className={exam.canEnterMarks ? "button-primary" : "button-secondary"} data-testid={`link-enter-marks-${cls.label.replace(/\s/g, "-")}`}>{exam.canEnterMarks ? <><Pencil size={14} /> Enter marks</> : <>View marks</>}<ArrowRight size={14} /></Link></div>
              <ProgressBar {...cls.progress} />
              <div className="exam-chips">{cls.subjects.map((s) => <span key={s.subjectId} className={`exam-chip ${s.complete ? "chip-done" : s.entered === 0 ? "exam-chip-warn" : ""}`} title={`${s.entered} of ${s.expected} entered, out of ${s.maximumMarks}`}>{s.complete && <ClipboardCheck size={11} />} {s.subjectName} {s.entered}/{s.expected}</span>)}</div>
            </article>)}</div>
          </section>)}
        <section className="surface"><div className="section-head"><div><span className="eyebrow">NOTIFICATIONS</span><h2><Bell size={15} /> Recent examination notices</h2></div><Link href="/notifications" className="quiet-link">All notifications</Link></div>
          {data.notifications.length === 0 ? <p className="exam-hint">No examination notices yet.</p> : <div className="activity-list">{data.notifications.map((n) => <article className="activity-row" key={n.id}><span className="activity-node"><span /></span><div className="activity-copy"><b>{n.title}{n.readAt === null ? " ·  new" : ""}</b><p>{n.body}</p>{n.examinationId && <Link href="/examinations" className="quiet-link">Go to examinations</Link>}</div></article>)}</div>}
        </section>
      </>}
  </div>;
}
