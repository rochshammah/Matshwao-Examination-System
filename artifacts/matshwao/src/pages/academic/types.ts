import type {
  AcademicConfiguration,
  AcademicYear,
  AcademicYearInput,
  GradeBoundary,
  Subject,
  SubjectInput,
} from "@workspace/api-client-react";

export type {
  AcademicConfiguration,
  AcademicYear,
  AcademicYearInput,
  GradeBoundary,
  Subject,
  SubjectInput,
};

export type AcademicTabProps = {
  configuration: AcademicConfiguration;
  canManage: boolean;
  busy: boolean;
};

export type SaveAcademicYear = (
  yearId: string | null,
  input: AcademicYearInput,
) => Promise<boolean>;

export type SaveSubject = (
  subjectId: string | null,
  input: SubjectInput,
) => Promise<boolean>;

export type SaveGradeBoundaries = (
  boundaries: GradeBoundary[],
) => Promise<boolean>;
