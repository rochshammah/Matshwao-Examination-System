import { eq } from "drizzle-orm";
import {
  classesTable,
  db,
  departmentsTable,
  standardsTable,
} from "@workspace/db";

const DEFAULT_DEPARTMENTS = [
  { name: "Infant Department", minimumStandard: 1, maximumStandard: 3 },
  { name: "Middle Department", minimumStandard: 4, maximumStandard: 5 },
  { name: "Upper Department", minimumStandard: 6, maximumStandard: 7 },
] as const;
const CLASS_CODES = ["A", "B", "C"] as const;

type AcademicExecutor = Pick<typeof db, "insert" | "select">;

export async function initializeSchoolAcademicDefaults(
  executor: AcademicExecutor,
  schoolId: string,
): Promise<void> {
  await executor
    .insert(departmentsTable)
    .values(
      DEFAULT_DEPARTMENTS.map((department) => ({
        schoolId,
        ...department,
      })),
    )
    .onConflictDoNothing();

  const departments = await executor
    .select()
    .from(departmentsTable)
    .where(eq(departmentsTable.schoolId, schoolId));
  const departmentForStandard = new Map<number, string>();
  for (let standard = 1; standard <= 7; standard += 1) {
    const department = departments.find(
      (item) =>
        standard >= item.minimumStandard &&
        standard <= item.maximumStandard,
    );
    if (!department) {
      throw new Error(`No department is configured for Standard ${standard}.`);
    }
    departmentForStandard.set(standard, department.id);
  }

  await executor
    .insert(standardsTable)
    .values(
      Array.from({ length: 7 }, (_, index) => ({
        schoolId,
        number: index + 1,
        departmentId: departmentForStandard.get(index + 1)!,
      })),
    )
    .onConflictDoNothing();

  const standards = await executor
    .select()
    .from(standardsTable)
    .where(eq(standardsTable.schoolId, schoolId));
  await executor
    .insert(classesTable)
    .values(
      standards.flatMap((standard) =>
        CLASS_CODES.map((code) => ({
          standardId: standard.id,
          code,
          isActive: false,
        })),
      ),
    )
    .onConflictDoNothing();
}

export async function ensureSchoolAcademicDefaults(
  schoolId: string,
): Promise<void> {
  await db.transaction((tx) =>
    initializeSchoolAcademicDefaults(tx, schoolId),
  );
}
