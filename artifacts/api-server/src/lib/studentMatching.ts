import { and, eq, ilike, or, sql } from "drizzle-orm";
import {
  db,
  studentNumberCountersTable,
  studentsTable,
} from "@workspace/db";

type StudentExecutor = Pick<typeof db, "insert" | "select" | "update">;

export type StudentMatchInput = {
  fullName: string;
  studentNumber?: string | null;
  dateOfBirth?: string | null;
};

export function normalizeStudentName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokenSimilarity(left: string, right: string): number {
  const leftTokens = new Set(left.split(" ").filter(Boolean));
  const rightTokens = new Set(right.split(" ").filter(Boolean));
  if (!leftTokens.size || !rightTokens.size) return 0;
  const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return (2 * overlap) / (leftTokens.size + rightTokens.size);
}

function bigramSimilarity(left: string, right: string): number {
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const bigrams = (value: string) =>
    new Set(
      Array.from({ length: value.length - 1 }, (_, index) =>
        value.slice(index, index + 2),
      ),
    );
  const leftBigrams = bigrams(left);
  const rightBigrams = bigrams(right);
  const overlap = [...leftBigrams].filter((bigram) =>
    rightBigrams.has(bigram),
  ).length;
  return (2 * overlap) / (leftBigrams.size + rightBigrams.size);
}

export function studentNameSimilarity(left: string, right: string): number {
  const normalizedLeft = normalizeStudentName(left);
  const normalizedRight = normalizeStudentName(right);
  if (!normalizedLeft || !normalizedRight) return 0;
  if (normalizedLeft === normalizedRight) return 1;
  return (
    tokenSimilarity(normalizedLeft, normalizedRight) * 0.65 +
    bigramSimilarity(normalizedLeft, normalizedRight) * 0.35
  );
}

export async function findPossibleStudentMatches(
  schoolId: string,
  input: StudentMatchInput,
  executor: StudentExecutor = db,
) {
  const normalizedName = normalizeStudentName(input.fullName);
  const tokens = normalizedName.split(" ").filter((token) => token.length >= 2);
  const nameConditions = (tokens.length ? tokens : [input.fullName.trim()])
    .filter(Boolean)
    .map((token) => ilike(studentsTable.fullName, `%${token}%`));

  const identityConditions = [...nameConditions];
  if (input.dateOfBirth) {
    identityConditions.push(
      eq(studentsTable.dateOfBirth, input.dateOfBirth),
    );
  }
  if (input.studentNumber?.trim()) {
    identityConditions.push(
      sql`lower(${studentsTable.studentNumber}) = lower(${input.studentNumber.trim()})`,
    );
  }

  const candidates = await executor
    .select({
      id: studentsTable.id,
      studentNumber: studentsTable.studentNumber,
      fullName: studentsTable.fullName,
      dateOfBirth: studentsTable.dateOfBirth,
      status: studentsTable.status,
    })
    .from(studentsTable)
    .where(
      and(
        eq(studentsTable.schoolId, schoolId),
        or(...identityConditions)!,
      ),
    )
    .limit(250);

  return candidates
    .map((candidate) => {
      const nameScore = studentNameSimilarity(input.fullName, candidate.fullName);
      const numberMatches =
        Boolean(input.studentNumber?.trim()) &&
        candidate.studentNumber.toLocaleLowerCase() ===
          input.studentNumber!.trim().toLocaleLowerCase();
      const dateMatches =
        Boolean(input.dateOfBirth) &&
        candidate.dateOfBirth === input.dateOfBirth;
      const similarity = Math.min(
        100,
        Math.round(
          (numberMatches ? 100 : nameScore * 82) + (dateMatches ? 18 : 0),
        ),
      );
      const reasons = [
        ...(numberMatches ? ["Student number matches"] : []),
        ...(nameScore >= 0.98
          ? ["Name matches exactly"]
          : nameScore >= 0.52
            ? ["Name is similar"]
            : []),
        ...(dateMatches ? ["Date of birth matches"] : []),
      ];
      return {
        ...candidate,
        similarity,
        reasons,
        isPossibleMatch:
          numberMatches ||
          nameScore >= 0.52 ||
          (dateMatches && nameScore >= 0.34),
      };
    })
    .filter((candidate) => candidate.isPossibleMatch)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 20)
    .map(({ isPossibleMatch: _isPossibleMatch, ...candidate }) => candidate);
}

export async function allocateStudentNumber(
  executor: StudentExecutor,
  schoolId: string,
): Promise<string> {
  await executor
    .insert(studentNumberCountersTable)
    .values({ schoolId, nextNumber: 1 })
    .onConflictDoNothing();

  const [counter] = await executor
    .select()
    .from(studentNumberCountersTable)
    .where(eq(studentNumberCountersTable.schoolId, schoolId))
    .for("update");
  if (!counter) throw new Error("Unable to reserve a student number.");

  let nextNumber = counter.nextNumber;
  let studentNumber = "";
  for (let attempt = 0; attempt < 100_000; attempt += 1) {
    studentNumber = `STU-${String(nextNumber).padStart(6, "0")}`;
    const [existing] = await executor
      .select({ id: studentsTable.id })
      .from(studentsTable)
      .where(
        and(
          eq(studentsTable.schoolId, schoolId),
          sql`lower(${studentsTable.studentNumber}) = lower(${studentNumber})`,
        ),
      )
      .limit(1);
    if (!existing) break;
    nextNumber += 1;
    studentNumber = "";
  }
  if (!studentNumber) {
    throw new Error("Unable to allocate a unique student number.");
  }

  await executor
    .update(studentNumberCountersTable)
    .set({ nextNumber: nextNumber + 1, updatedAt: new Date() })
    .where(eq(studentNumberCountersTable.schoolId, schoolId));
  return studentNumber;
}
