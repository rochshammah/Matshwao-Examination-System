import { Router, type IRouter } from "express";
import authRouter from "./auth";
import academicRouter from "./academic";
import dashboardRouter from "./dashboard";
import examinationsRouter from "./examinations";
import marksRouter from "./marks";
import analysisRouter from "./analysis";
import healthRouter from "./health";
import notificationsRouter from "./notifications";
import schoolsRouter from "./schools";
import studentsRouter from "./students";
import usersRouter from "./users";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(academicRouter);
router.use(dashboardRouter);
router.use(examinationsRouter);
router.use(marksRouter);
router.use(analysisRouter);
router.use(schoolsRouter);
router.use(studentsRouter);
router.use(usersRouter);
router.use(notificationsRouter);

export default router;
