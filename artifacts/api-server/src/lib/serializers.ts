import { count, eq } from "drizzle-orm";
import {
  db,
  membershipsTable,
  schoolsTable,
} from "@workspace/db";
import type { User } from "@workspace/db";

export async function serializeUser(
  user: User,
  options: {
    includeInactiveMemberships?: boolean;
    allowedSchoolIds?: readonly string[];
    includeMembershipDetails?: boolean;
  } = {},
) {
  const membershipRows = await db
    .select({
      membershipId: membershipsTable.id,
      schoolId: membershipsTable.schoolId,
      schoolName: schoolsTable.name,
      role: membershipsTable.role,
      isActive: membershipsTable.isActive,
      updatedAt: membershipsTable.updatedAt,
    })
    .from(membershipsTable)
    .innerJoin(schoolsTable, eq(schoolsTable.id, membershipsTable.schoolId))
    .where(eq(membershipsTable.userId, user.id));

  const memberships = membershipRows
    .filter(
      (membership) =>
        (options.includeInactiveMemberships || membership.isActive) &&
        (!options.allowedSchoolIds ||
          options.allowedSchoolIds.includes(membership.schoolId)),
    )
    .map((membership) =>
      options.includeMembershipDetails
        ? {
            membershipId: membership.membershipId,
            schoolId: membership.schoolId,
            schoolName: membership.schoolName,
            role: membership.role,
            isActive: membership.isActive,
            updatedAt: membership.updatedAt.toISOString(),
          }
        : {
            schoolId: membership.schoolId,
            schoolName: membership.schoolName,
            role: membership.role,
          },
    );

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    status: user.status,
    platformRole: user.platformRole,
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    memberships,
    createdAt: user.createdAt.toISOString(),
    lastSeenAt: user.lastSeenAt?.toISOString() ?? null,
  };
}

export async function serializeCurrentUser(user: User) {
  const { createdAt: _createdAt, lastSeenAt: _lastSeenAt, ...currentUser } =
    await serializeUser(user, { includeInactiveMemberships: true });
  return currentUser;
}

export async function serializeSchool(school: {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended";
  timezone: string;
  createdAt: Date;
}) {
  const [{ memberCount }] = await db
    .select({ memberCount: count() })
    .from(membershipsTable)
    .where(eq(membershipsTable.schoolId, school.id));

  return {
    id: school.id,
    name: school.name,
    slug: school.slug,
    status: school.status,
    timezone: school.timezone,
    createdAt: school.createdAt.toISOString(),
    memberCount: Number(memberCount ?? 0),
  };
}

export async function serializeUsers(
  users: User[],
  allowedSchoolIds?: readonly string[],
) {
  return Promise.all(
    users.map((user) =>
      serializeUser(user, {
        includeInactiveMemberships: true,
        allowedSchoolIds,
        includeMembershipDetails: true,
      }),
    ),
  );
}
