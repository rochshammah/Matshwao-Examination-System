import { Router, type IRouter } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  GetNotificationsQueryParams,
  GetNotificationsResponse,
  MarkNotificationReadParams,
  MarkNotificationReadResponse,
} from "@workspace/api-zod";
import { db, notificationsTable } from "@workspace/db";
import {
  loadCurrentUser,
  requireActiveAccount,
  requireSameOrigin,
} from "../middlewares/appAuth";

const router: IRouter = Router();

router.get(
  "/notifications",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedQuery = GetNotificationsQueryParams.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: parsedQuery.error.message });
      return;
    }

    const notifications = await db
      .select()
      .from(notificationsTable)
      .where(
        parsedQuery.data.unreadOnly
          ? and(
              eq(notificationsTable.userId, req.appUser!.id),
              isNull(notificationsTable.readAt),
            )
          : eq(notificationsTable.userId, req.appUser!.id),
      )
      .orderBy(desc(notificationsTable.createdAt));

    res.json(
      GetNotificationsResponse.parse(
        notifications.map((notification) => ({
          id: notification.id,
          title: notification.title,
          body: notification.body,
          kind: notification.kind,
          examinationId: notification.examinationId,
          readAt: notification.readAt?.toISOString() ?? null,
          createdAt: notification.createdAt.toISOString(),
        })),
      ),
    );
  },
);

router.patch(
  "/notifications/:notificationId/read",
  requireSameOrigin,
  loadCurrentUser,
  requireActiveAccount,
  async (req, res): Promise<void> => {
    const parsedParams = MarkNotificationReadParams.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }

    const [notification] = await db
      .update(notificationsTable)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notificationsTable.id, parsedParams.data.notificationId),
          eq(notificationsTable.userId, req.appUser!.id),
        ),
      )
      .returning();
    if (!notification) {
      res.status(404).json({ error: "Notification not found." });
      return;
    }

    res.json(
      MarkNotificationReadResponse.parse({
        id: notification.id,
        title: notification.title,
        body: notification.body,
        kind: notification.kind,
        examinationId: notification.examinationId,
        readAt: notification.readAt?.toISOString() ?? null,
        createdAt: notification.createdAt.toISOString(),
      }),
    );
  },
);

export default router;
