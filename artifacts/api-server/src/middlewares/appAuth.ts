import { clerkClient, getAuth } from "@clerk/express";
import type { RequestHandler } from "express";
import { and, eq, sql } from "drizzle-orm";
import {
  auditLogsTable,
  db,
  invitationsTable,
  membershipsTable,
  notificationsTable,
  schoolsTable,
  usersTable,
} from "@workspace/db";
import type { User } from "@workspace/db";
import {
  canManageSchoolScope,
  isActiveStatus,
  isPlatformAdmin,
} from "../lib/authorization";
import { getClerkProxyHost } from "./clerkProxyMiddleware";

declare global {
  namespace Express {
    interface Request {
      appUser?: User;
    }
  }
}

export const loadCurrentUser: RequestHandler = async (
  req,
  res,
  next,
): Promise<void> => {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Sign in to continue." });
    return;
  }

  try {
    const [existingUser] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.clerkUserId, userId))
      .limit(1);

    if (existingUser) {
      let currentUser = existingUser;
      if (
        !currentUser.lastSeenAt ||
        Date.now() - currentUser.lastSeenAt.getTime() > 5 * 60 * 1000
      ) {
        const [updatedUser] = await db
          .update(usersTable)
          .set({ lastSeenAt: new Date() })
          .where(eq(usersTable.id, currentUser.id))
          .returning();
        if (updatedUser) currentUser = updatedUser;
      }
      await acceptPendingInvitations(currentUser);
      const [refreshedUser] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, currentUser.id))
        .limit(1);
      req.appUser = refreshedUser ?? currentUser;
      next();
      return;
    }

    const clerkUser = await clerkClient.users.getUser(userId);
    const primaryEmail =
      clerkUser.emailAddresses.find(
        (emailAddress) => emailAddress.id === clerkUser.primaryEmailAddressId,
      ) ?? clerkUser.emailAddresses[0];
    const email = primaryEmail?.emailAddress.trim().toLowerCase();
    const emailIsVerified = primaryEmail?.verification?.status === "verified";

    if (!email || !emailIsVerified) {
      res.status(403).json({
        error: "Verify an email address before accessing Matshwao.",
      });
      return;
    }

    const fullName =
      [clerkUser.firstName, clerkUser.lastName]
        .filter((part): part is string => Boolean(part?.trim()))
        .join(" ")
        .trim() || email;

    const [emailOwner] = await db
      .select()
      .from(usersTable)
      .where(sql`lower(${usersTable.email}) = ${email}`)
      .limit(1);
    if (emailOwner) {
      if (!emailOwner.clerkUserId.startsWith("pending_invite:")) {
        res.status(409).json({
          error:
            "This email is already linked to another account. Contact a platform administrator.",
        });
        return;
      }

      const [linkedUser] = await db
        .update(usersTable)
        .set({
          clerkUserId: userId,
          fullName,
          emailVerifiedAt: new Date(),
          lastSeenAt: new Date(),
        })
        .where(eq(usersTable.id, emailOwner.id))
        .returning();
      if (!linkedUser) {
        res.status(500).json({ error: "Unable to link your Matshwao account." });
        return;
      }

      await acceptPendingInvitations(linkedUser);
      const [refreshedUser] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, linkedUser.id))
        .limit(1);
      req.appUser = refreshedUser ?? linkedUser;
      next();
      return;
    }

    const [createdUser] = await db
      .insert(usersTable)
      .values({
        clerkUserId: userId,
        email,
        fullName,
        status: "pending",
        emailVerifiedAt: new Date(),
        lastSeenAt: new Date(),
      })
      .returning();

    if (!createdUser) {
      res.status(500).json({ error: "Unable to create your Matshwao profile." });
      return;
    }

    await acceptPendingInvitations(createdUser);
    const [refreshedUser] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, createdUser.id))
      .limit(1);
    req.appUser = refreshedUser ?? createdUser;
    next();
  } catch (error) {
    req.log.error({ err: error, clerkUserId: userId }, "Unable to load app user");
    res.status(500).json({ error: "Unable to load your Matshwao account." });
  }
};

async function acceptPendingInvitations(user: User): Promise<void> {
  if (user.status === "suspended" || user.status === "deactivated") return;

  const pendingInvitations = await db
    .select({
      id: invitationsTable.id,
      schoolId: invitationsTable.schoolId,
      role: invitationsTable.role,
      invitedByUserId: invitationsTable.invitedByUserId,
      fullName: invitationsTable.fullName,
    })
    .from(invitationsTable)
    .where(
      and(
        sql`lower(${invitationsTable.email}) = ${user.email.toLowerCase()}`,
        eq(invitationsTable.status, "pending"),
      ),
    );

  if (pendingInvitations.length === 0) return;

  await db.transaction(async (tx) => {
    for (const invitation of pendingInvitations) {
      await tx
        .insert(membershipsTable)
        .values({
          userId: user.id,
          schoolId: invitation.schoolId,
          role: invitation.role,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [membershipsTable.userId, membershipsTable.schoolId],
          set: {
            role: invitation.role,
            isActive: true,
            updatedAt: new Date(),
          },
        });

      await tx
        .update(invitationsTable)
        .set({ status: "accepted", acceptedAt: new Date() })
        .where(eq(invitationsTable.id, invitation.id));

      await tx.insert(auditLogsTable).values({
        actorUserId: user.id,
        schoolId: invitation.schoolId,
        action: "school_invitation.accepted",
        targetType: "school_membership",
        targetId: invitation.id,
        targetName: user.email,
      });

      if (invitation.invitedByUserId !== user.id) {
        const [school] = await tx
          .select({ name: schoolsTable.name })
          .from(schoolsTable)
          .where(eq(schoolsTable.id, invitation.schoolId))
          .limit(1);
        await tx.insert(notificationsTable).values({
          userId: invitation.invitedByUserId,
          title: "School invitation accepted",
          body: `${invitation.fullName} joined ${school?.name ?? "a school"}.`,
        });
      }
    }

    await tx
      .update(usersTable)
      .set({ status: "active" })
      .where(eq(usersTable.id, user.id));
  });
}

export const requireActiveAccount: RequestHandler = (req, res, next): void => {
  if (!req.appUser) {
    res.status(401).json({ error: "Sign in to continue." });
    return;
  }
  if (!isActiveStatus(req.appUser.status)) {
    res.status(403).json({
      error:
        req.appUser.status === "pending"
          ? "Your account is waiting for an invitation or administrator activation."
          : "This account is not active. Contact a platform administrator.",
    });
    return;
  }
  next();
};

export const requirePlatformAdmin: RequestHandler = (req, res, next): void => {
  if (!req.appUser || !isPlatformAdmin(req.appUser.platformRole)) {
    res.status(403).json({ error: "Platform administrator permission required." });
    return;
  }
  next();
};

export const requireSameOrigin: RequestHandler = (req, res, next): void => {
  const expectedHost = getClerkProxyHost(req)?.toLowerCase();
  const originHeader = req.get("origin");
  if (!expectedHost) {
    res.status(403).json({ error: "Unable to verify the request origin." });
    return;
  }

  if (originHeader) {
    try {
      const origin = new URL(originHeader);
      if (origin.host.toLowerCase() === expectedHost) {
        next();
        return;
      }
    } catch {
      // Reject malformed Origin headers below.
    }
  } else if (req.get("sec-fetch-site") === "same-origin") {
    next();
    return;
  }

  res.status(403).json({ error: "Cross-origin requests are not allowed." });
};

export function hasSchoolRole(
  user: User,
  role: "super_teacher" | "teacher" | "hod",
  schoolId: string,
): Promise<boolean> {
  return db
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        eq(membershipsTable.schoolId, schoolId),
        eq(membershipsTable.role, role),
        eq(membershipsTable.isActive, true),
      ),
    )
    .limit(1)
    .then((rows) => rows.length > 0);
}

export function getAccessibleSchoolIds(user: User): Promise<string[]> {
  return db
    .select({ schoolId: membershipsTable.schoolId })
    .from(membershipsTable)
    .innerJoin(schoolsTable, eq(schoolsTable.id, membershipsTable.schoolId))
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        eq(membershipsTable.isActive, true),
        eq(schoolsTable.status, "active"),
      ),
    )
    .then((rows) => rows.map((row) => row.schoolId));
}

export async function canManageSchool(
  user: User,
  schoolId: string,
): Promise<boolean> {
  const memberships = await db
    .select({
      schoolId: membershipsTable.schoolId,
      role: membershipsTable.role,
      isActive: membershipsTable.isActive,
    })
    .from(membershipsTable)
    .where(eq(membershipsTable.userId, user.id));
  return canManageSchoolScope(user.platformRole, schoolId, memberships);
}
