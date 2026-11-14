import { Link } from "wouter";
import { Building2, UsersRound } from "lucide-react";
import type { AcademicTabProps } from "./types";

export function DepartmentsTab({
  configuration,
  canManage,
  busy,
  onAssignHod,
}: AcademicTabProps & {
  onAssignHod: (departmentId: string, userId: string | null) => void;
}) {
  return (
    <section className="academic-section">
      <div className="academic-section-intro">
        <div className="academic-section-icon"><Building2 size={18} /></div>
        <div>
          <h2>Departments</h2>
          <p>Each school starts with the three departments used across Standards 1–7.</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table academic-table">
          <thead>
            <tr>
              <th>Department</th>
              <th>Standards</th>
              <th>Head of department</th>
            </tr>
          </thead>
          <tbody>
            {configuration.departments.map((department) => (
              <tr key={department.id}>
                <td><strong>{department.name}</strong></td>
                <td>Standards {department.minimumStandard}–{department.maximumStandard}</td>
                <td>
                  <select
                    className="academic-select"
                    aria-label={`Head of department for ${department.name}`}
                    value={department.headOfDepartmentUserId ?? ""}
                    disabled={!canManage || busy}
                    onChange={(event) =>
                      onAssignHod(department.id, event.target.value || null)
                    }
                  >
                    <option value="">Unassigned</option>
                    {department.headOfDepartmentUserId &&
                      !configuration.hodCandidates.some(
                        (candidate) =>
                          candidate.id === department.headOfDepartmentUserId,
                      ) && (
                        <option value={department.headOfDepartmentUserId}>
                          {department.headOfDepartmentName ?? "Inactive HOD"}
                        </option>
                      )}
                    {configuration.hodCandidates.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.fullName}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {configuration.hodCandidates.length === 0 && (
        <div className="academic-help-row">
          <UsersRound size={16} />
          <span>
            No active HODs are available yet.{" "}
            {canManage ? (
              <Link href="/users">Invite or assign a Head of department</Link>
            ) : (
              "Ask a school administrator to invite one."
            )}
          </span>
        </div>
      )}
      {!canManage && (
        <p className="academic-readonly-note">
          You can view this setup, but only a Super Teacher can change department assignments.
        </p>
      )}
    </section>
  );
}
