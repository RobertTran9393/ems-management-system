import { Router, Request, Response } from 'express';
import { prisma } from '../../lib/prisma';
import { EnrollmentStatus, OrderStatus, InstallmentStatus } from '@prisma/client';
import { requireAuth, requireRoles } from '../../middlewares/auth.middleware';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

interface DateRange {
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  intervals: { label: string; start: Date; end: Date }[];
}

/**
 * Helper to compute date bounds and chart intervals
 */
function getDateRange(period: string, refDateStr?: string, customStart?: string, customEnd?: string): DateRange {
  let ref = refDateStr ? new Date(refDateStr) : new Date();
  if (isNaN(ref.getTime())) {
    ref = new Date();
  }
  const y = ref.getFullYear();
  const m = ref.getMonth(); // 0-11
  const d = ref.getDate();

  let start: Date;
  let end: Date;
  let prevStart: Date;
  let prevEnd: Date;
  const intervals: { label: string; start: Date; end: Date }[] = [];

  if (period === 'day') {
    start = new Date(y, m, d, 0, 0, 0, 0);
    end = new Date(y, m, d, 23, 59, 59, 999);
    prevStart = new Date(y, m, d - 1, 0, 0, 0, 0);
    prevEnd = new Date(y, m, d - 1, 23, 59, 59, 999);

    // 6 time buckets during daytime
    const hours = [
      { label: '07h-10h', h1: 7, h2: 10 },
      { label: '10h-12h', h1: 10, h2: 12 },
      { label: '12h-15h', h1: 12, h2: 15 },
      { label: '15h-17h', h1: 15, h2: 17 },
      { label: '17h-19h', h1: 17, h2: 19 },
      { label: '19h-22h', h1: 19, h2: 22 },
    ];
    for (const h of hours) {
      intervals.push({
        label: h.label,
        start: new Date(y, m, d, h.h1, 0, 0, 0),
        end: new Date(y, m, d, h.h2, 0, 0, 0),
      });
    }
  } else if (period === 'week') {
    const dayOfWeek = ref.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    start = new Date(y, m, d + diffToMonday, 0, 0, 0, 0);
    end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);

    prevStart = new Date(start);
    prevStart.setDate(start.getDate() - 7);
    prevEnd = new Date(prevStart);
    prevEnd.setDate(prevStart.getDate() + 6);
    prevEnd.setHours(23, 59, 59, 999);

    const weekLabels = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ Nhật'];
    for (let i = 0; i < 7; i++) {
      const curDayStart = new Date(start);
      curDayStart.setDate(start.getDate() + i);
      const curDayEnd = new Date(curDayStart);
      curDayEnd.setHours(23, 59, 59, 999);
      intervals.push({
        label: `${weekLabels[i]} (${curDayStart.getDate()}/${curDayStart.getMonth() + 1})`,
        start: curDayStart,
        end: curDayEnd,
      });
    }
  } else if (period === 'year') {
    start = new Date(y, 0, 1, 0, 0, 0, 0);
    end = new Date(y, 11, 31, 23, 59, 59, 999);
    prevStart = new Date(y - 1, 0, 1, 0, 0, 0, 0);
    prevEnd = new Date(y - 1, 11, 31, 23, 59, 59, 999);

    for (let mo = 0; mo < 12; mo++) {
      const moStart = new Date(y, mo, 1, 0, 0, 0, 0);
      const moEnd = new Date(y, mo + 1, 0, 23, 59, 59, 999);
      intervals.push({
        label: `Thg ${mo + 1}`,
        start: moStart,
        end: moEnd,
      });
    }
  } else if (period === 'custom' && customStart && customEnd) {
    let cStart = new Date(customStart);
    let cEnd = new Date(customEnd);
    if (isNaN(cStart.getTime()) || isNaN(cEnd.getTime()) || cStart > cEnd) {
      cStart = new Date(y, m, 1, 0, 0, 0, 0);
      cEnd = new Date(y, m + 1, 0, 23, 59, 59, 999);
    }
    start = cStart;
    start.setHours(0, 0, 0, 0);
    end = cEnd;
    end.setHours(23, 59, 59, 999);
    const duration = Math.max(1000, end.getTime() - start.getTime());
    prevEnd = new Date(start.getTime() - 1);
    prevStart = new Date(prevEnd.getTime() - duration);

    // Split custom range into 4 equal segments
    const step = Math.max(1, Math.floor(duration / 4));
    for (let i = 0; i < 4; i++) {
      const segStart = new Date(start.getTime() + i * step);
      const segEnd = i === 3 ? end : new Date(start.getTime() + (i + 1) * step - 1);
      intervals.push({
        label: `${segStart.getDate()}/${segStart.getMonth() + 1} - ${segEnd.getDate()}/${segEnd.getMonth() + 1}`,
        start: segStart,
        end: segEnd,
      });
    }
  } else {
    // Default: 'month'
    start = new Date(y, m, 1, 0, 0, 0, 0);
    end = new Date(y, m + 1, 0, 23, 59, 59, 999);
    prevStart = new Date(y, m - 1, 1, 0, 0, 0, 0);
    prevEnd = new Date(y, m, 0, 23, 59, 59, 999);

    // 4 weeks of the month
    const totalDays = end.getDate();
    intervals.push({
      label: 'Tuần 1 (1-7)',
      start: new Date(y, m, 1, 0, 0, 0, 0),
      end: new Date(y, m, 7, 23, 59, 59, 999),
    });
    intervals.push({
      label: 'Tuần 2 (8-14)',
      start: new Date(y, m, 8, 0, 0, 0, 0),
      end: new Date(y, m, 14, 23, 59, 59, 999),
    });
    intervals.push({
      label: 'Tuần 3 (15-21)',
      start: new Date(y, m, 15, 0, 0, 0, 0),
      end: new Date(y, m, 21, 23, 59, 59, 999),
    });
    intervals.push({
      label: `Tuần 4 (22-${totalDays})`,
      start: new Date(y, m, 22, 0, 0, 0, 0),
      end: new Date(y, m, totalDays, 23, 59, 59, 999),
    });
  }

  return { start, end, prevStart, prevEnd, intervals };
}

/**
 * GET /api/dashboard/metrics
 * Main analytical API for Admin, Managers, and Teachers
 */
dashboardRouter.get('/metrics', async (req: Request, res: Response) => {
  try {
    const {
      period = 'month',
      date,
      startDate,
      endDate,
      branchId = 'all',
      teacherId,
      scope = 'all', // 'all' or 'mine'
    } = req.query;

    const authUser = req.user;
    const isTeacher = authUser?.role === 'TEACHER';
    const effectiveTeacherId = isTeacher ? authUser.userId : (teacherId as string | undefined);
    const effectiveBranchId = (branchId === 'all' || !branchId) ? undefined : String(branchId);

    const teacherUser = effectiveTeacherId
      ? await prisma.user.findUnique({ where: { id: effectiveTeacherId }, select: { fullName: true } })
      : null;

    // 1. Calculate Date Bounds
    const dateRange = getDateRange(
      String(period),
      date ? String(date) : undefined,
      startDate ? String(startDate) : undefined,
      endDate ? String(endDate) : undefined
    );

    const { start, end, prevStart, prevEnd, intervals } = dateRange;

    // 2. Fetch Branches
    const branches = await prisma.branch.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, code: true, name: true },
    });

    // 3. Compute Metrics for CURRENT Period & PREVIOUS Period
    // --- 3.1. DOANH THU (Revenue) ---
    // Orders in current period
    const orderWhere: any = {
      createdAt: { gte: start, lte: end },
    };
    if (effectiveBranchId) {
      orderWhere.branchId = effectiveBranchId;
    }
    if (effectiveTeacherId) {
      const teacherClassCourses = await prisma.class.findMany({
        where: { mainTeacherId: effectiveTeacherId },
        select: { courseId: true },
      });
      const courseIds = teacherClassCourses.map((c) => c.courseId);

      orderWhere.OR = [
        { createdById: effectiveTeacherId },
        ...(teacherUser?.fullName ? [{ cashierName: teacherUser.fullName }] : []),
        ...(courseIds.length > 0 ? [{ items: { some: { referenceId: { in: courseIds } } } }] : []),
      ];
    }

    const currentOrders = await prisma.order.findMany({
      where: orderWhere,
      select: {
        id: true,
        orderCode: true,
        finalTotal: true,
        paidAmount: true,
        remainingDebt: true,
        paymentStatus: true,
        createdAt: true,
        branchId: true,
        createdById: true,
        cashierName: true,
        studentId: true,
        items: { select: { itemType: true, referenceId: true, totalPrice: true } },
      },
    });

    // Collected cash installments in current period
    const installmentWhere: any = {
      status: InstallmentStatus.PAID,
      paidAt: { gte: start, lte: end },
    };
    if (effectiveBranchId) {
      installmentWhere.order = { branchId: effectiveBranchId };
    }
    if (effectiveTeacherId) {
      installmentWhere.confirmedBy = effectiveTeacherId;
    }

    const currentInstallments = await prisma.paymentInstallment.findMany({
      where: installmentWhere,
      select: {
        id: true,
        amount: true,
        paidAt: true,
        paymentMethod: true,
        order: { select: { branchId: true } },
      },
    });

    const totalRevenueCurrent = currentOrders.reduce((sum, o) => sum + Number(o.paidAmount), 0);
    const totalOrderValueCurrent = currentOrders.reduce((sum, o) => sum + Number(o.finalTotal), 0);
    const totalDebtCurrent = currentOrders.reduce((sum, o) => sum + Number(o.remainingDebt), 0);

    // Previous period revenue for growth calculation
    const prevOrderWhere: any = {
      createdAt: { gte: prevStart, lte: prevEnd },
    };
    if (effectiveBranchId) prevOrderWhere.branchId = effectiveBranchId;
    if (effectiveTeacherId) {
      prevOrderWhere.OR = [{ createdById: effectiveTeacherId }];
    }
    const prevOrders = await prisma.order.findMany({
      where: prevOrderWhere,
      select: { paidAmount: true },
    });
    const totalRevenuePrev = prevOrders.reduce((sum, o) => sum + Number(o.paidAmount), 0);

    // --- 3.2. SỐ HỌC VIÊN ĐANG HỌC (Active Students) ---
    const activeEnrollmentWhere: any = {
      status: EnrollmentStatus.ACTIVE,
    };
    if (effectiveBranchId) {
      activeEnrollmentWhere.student = { branchId: effectiveBranchId };
    }
    if (effectiveTeacherId) {
      activeEnrollmentWhere.OR = [
        { assignedTeacherId: effectiveTeacherId },
        { currentClass: { mainTeacherId: effectiveTeacherId } },
      ];
    }

    const activeEnrollments = await prisma.enrollment.findMany({
      where: activeEnrollmentWhere,
      select: {
        id: true,
        studentId: true,
        courseId: true,
        student: { select: { branchId: true } },
        course: { select: { subjectType: true, name: true } },
      },
    });

    const uniqueActiveStudentIds = new Set(activeEnrollments.map((e) => e.studentId));
    const activeStudentsCount = uniqueActiveStudentIds.size;
    const activeEnrollmentsCount = activeEnrollments.length;

    // --- 3.3. SỐ HỌC VIÊN HOÀN TẤT KHOÁ TRONG KỲ (Completed Students) ---
    const completedEnrollmentWhere: any = {
      status: EnrollmentStatus.COMPLETED,
      completionDate: { gte: start, lte: end },
    };
    if (effectiveBranchId) {
      completedEnrollmentWhere.student = { branchId: effectiveBranchId };
    }
    if (effectiveTeacherId) {
      completedEnrollmentWhere.OR = [
        { assignedTeacherId: effectiveTeacherId },
        { currentClass: { mainTeacherId: effectiveTeacherId } },
      ];
    }

    const completedEnrollments = await prisma.enrollment.findMany({
      where: completedEnrollmentWhere,
      select: {
        id: true,
        studentId: true,
        completionDate: true,
        isOnTimeLevelUp: true,
        student: { select: { id: true, fullName: true, studentCode: true, branchId: true } },
        course: { select: { name: true } },
      },
      orderBy: { completionDate: 'desc' },
    });

    const completedStudentsCount = new Set(completedEnrollments.map((e) => e.studentId)).size;
    const onTimeLevelUpCount = completedEnrollments.filter((e) => e.isOnTimeLevelUp).length;

    // Previous period completed for growth
    const prevCompletedWhere: any = {
      status: EnrollmentStatus.COMPLETED,
      completionDate: { gte: prevStart, lte: prevEnd },
    };
    if (effectiveBranchId) prevCompletedWhere.student = { branchId: effectiveBranchId };
    if (effectiveTeacherId) {
      prevCompletedWhere.OR = [
        { assignedTeacherId: effectiveTeacherId },
        { currentClass: { mainTeacherId: effectiveTeacherId } },
      ];
    }
    const prevCompleted = await prisma.enrollment.findMany({
      where: prevCompletedWhere,
      select: { studentId: true },
    });
    const completedStudentsPrev = new Set(prevCompleted.map((e) => e.studentId)).size;

    // --- 3.4. SỐ HỌC VIÊN MỚI TRONG KỲ (New Students) ---
    let newStudentsCount = 0;
    let recentNewStudentsList: any[] = [];

    if (effectiveTeacherId) {
      // New enrollments assigned to this teacher in this period
      const newTeacherEnrollments = await prisma.enrollment.findMany({
        where: {
          createdAt: { gte: start, lte: end },
          OR: [
            { assignedTeacherId: effectiveTeacherId },
            { currentClass: { mainTeacherId: effectiveTeacherId } },
          ],
        },
        select: {
          id: true,
          studentId: true,
          createdAt: true,
          student: { select: { id: true, fullName: true, studentCode: true, parentPhone: true, branchId: true } },
          course: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      newStudentsCount = new Set(newTeacherEnrollments.map((e) => e.studentId)).size;
      recentNewStudentsList = newTeacherEnrollments.slice(0, 5).map((e) => ({
        id: e.student.id,
        fullName: e.student.fullName,
        studentCode: e.student.studentCode,
        parentPhone: e.student.parentPhone,
        courseName: e.course?.name,
        createdAt: e.createdAt,
      }));
    } else {
      const studentWhere: any = {
        createdAt: { gte: start, lte: end },
      };
      if (effectiveBranchId) studentWhere.branchId = effectiveBranchId;

      const newStudents = await prisma.student.findMany({
        where: studentWhere,
        select: {
          id: true,
          fullName: true,
          studentCode: true,
          parentPhone: true,
          branchId: true,
          createdAt: true,
          branch: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      newStudentsCount = newStudents.length;
      recentNewStudentsList = newStudents.slice(0, 5);
    }

    // Previous new students
    let newStudentsPrev = 0;
    if (effectiveTeacherId) {
      const prevTeEnrollments = await prisma.enrollment.findMany({
        where: {
          createdAt: { gte: prevStart, lte: prevEnd },
          OR: [
            { assignedTeacherId: effectiveTeacherId },
            { currentClass: { mainTeacherId: effectiveTeacherId } },
          ],
        },
        select: { studentId: true },
      });
      newStudentsPrev = new Set(prevTeEnrollments.map((e) => e.studentId)).size;
    } else {
      const prevStudentWhere: any = { createdAt: { gte: prevStart, lte: prevEnd } };
      if (effectiveBranchId) prevStudentWhere.branchId = effectiveBranchId;
      newStudentsPrev = await prisma.student.count({ where: prevStudentWhere });
    }

    // --- 4. TREND CHART DATA (Chuỗi thời gian) ---
    const trendData = [];
    for (const interval of intervals) {
      // Revenue in interval
      const intervalOrders = currentOrders.filter(
        (o) => o.createdAt >= interval.start && o.createdAt <= interval.end
      );
      const intervalRev = intervalOrders.reduce((sum, o) => sum + Number(o.paidAmount), 0);

      // Completed in interval
      const intervalCompleted = completedEnrollments.filter(
        (e) => e.completionDate && e.completionDate >= interval.start && e.completionDate <= interval.end
      );

      // New enrollments/students in interval
      const intervalNew = await prisma.enrollment.count({
        where: {
          createdAt: { gte: interval.start, lte: interval.end },
          ...(effectiveBranchId ? { student: { branchId: effectiveBranchId } } : {}),
          ...(effectiveTeacherId
            ? {
                OR: [
                  { assignedTeacherId: effectiveTeacherId },
                  { currentClass: { mainTeacherId: effectiveTeacherId } },
                ],
              }
            : {}),
        },
      });

      trendData.push({
        label: interval.label,
        revenue: intervalRev,
        newStudents: intervalNew,
        completedStudents: intervalCompleted.length,
      });
    }

    // --- 5. BREAKDOWN BY BRANCH (Khi xem tổng thể hoặc so sánh) ---
    const branchBreakdown = [];
    for (const b of branches) {
      const bOrders = currentOrders.filter((o) => o.branchId === b.id);
      const bRev = bOrders.reduce((sum, o) => sum + Number(o.paidAmount), 0);
      const bActive = activeEnrollments.filter((e) => e.student.branchId === b.id).length;
      const bCompleted = completedEnrollments.filter((e) => e.student.branchId === b.id).length;

      branchBreakdown.push({
        branchId: b.id,
        branchName: b.name,
        branchCode: b.code,
        revenue: bRev,
        activeStudents: bActive,
        completedStudents: bCompleted,
      });
    }

    // --- 6. BREAKDOWN BY SUBJECT / PRODUCT ---
    let toanCount = 0;
    let kyNangCount = 0;
    let productCount = 0;
    let toanRevenue = 0;
    let kyNangRevenue = 0;
    let productRevenue = 0;

    const allCoursesForLookup = await prisma.course.findMany({ select: { id: true, subjectType: true } });
    const courseSubjectMap = new Map(allCoursesForLookup.map((c) => [c.id, c.subjectType]));

    for (const order of currentOrders) {
      const orderPaid = Number(order.paidAmount);
      const orderGross = order.items.reduce((s, it) => s + Number(it.totalPrice), 0);
      const paidRatio = orderGross > 0 ? orderPaid / orderGross : 0;

      for (const item of order.items) {
        const val = Math.round(Number(item.totalPrice) * paidRatio);
        if (item.itemType === 'PRODUCT') {
          productCount++;
          productRevenue += val;
        } else if (item.itemType === 'COURSE') {
          const subj = courseSubjectMap.get(item.referenceId);
          if (subj === 'KY_NANG_SONG') {
            kyNangCount++;
            kyNangRevenue += val;
          } else {
            toanCount++;
            toanRevenue += val;
          }
        } else if (item.itemType === 'COMBO') {
          toanCount++;
          toanRevenue += val;
        }
      }
    }

    for (const enr of activeEnrollments) {
      if (enr.course?.subjectType === 'TOAN_TRI_TUE') {
        toanCount++;
      } else if (enr.course?.subjectType === 'KY_NANG_SONG') {
        kyNangCount++;
      }
    }

    // --- 7. RECENT RECEIPTS / ORDERS ---
    const recentOrders = await prisma.order.findMany({
      where: orderWhere,
      select: {
        id: true,
        orderCode: true,
        finalTotal: true,
        paidAmount: true,
        paymentStatus: true,
        createdAt: true,
        cashierName: true,
        student: { select: { fullName: true, studentCode: true } },
        branch: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });

    // Helper for percentage growth
    const calcGrowth = (curr: number, prev: number) => {
      if (prev === 0) return curr > 0 ? 100 : 0;
      return Math.round(((curr - prev) / prev) * 100);
    };

    // --- 8. TARGETS (CHỈ TIÊU DOANH SỐ & HỌC VIÊN MỚI) ---
    const targetMonth = start.getMonth() + 1;
    const targetYear = start.getFullYear();

    // Query all active staff in branch or all
    const staffWhere: any = { status: 'ACTIVE' };
    if (effectiveBranchId) {
      staffWhere.branchId = effectiveBranchId;
    }
    const relevantStaff = await prisma.user.findMany({
      where: staffWhere,
      select: {
        id: true,
        fullName: true,
        role: true,
        branchId: true,
        branch: { select: { name: true } },
      },
    });

    const relevantStaffIds = relevantStaff.map((s) => s.id);

    // Fetch individual staff targets for this month & year
    const staffTargets = await prisma.staffTarget.findMany({
      where: {
        month: targetMonth,
        year: targetYear,
        userId: { in: relevantStaffIds },
      },
    });

    // If teacher scope: find this teacher's target
    let sumStaffTargetRev = 0;
    let sumStaffTargetNew = 0;

    if (effectiveTeacherId) {
      const myTarget = staffTargets.find((t) => t.userId === effectiveTeacherId);
      sumStaffTargetRev = myTarget ? Number(myTarget.targetRevenue) : 0;
      sumStaffTargetNew = myTarget ? Number(myTarget.targetNewStudents) : 0;
    } else {
      // Sum across all relevant staff in this center / all centers
      sumStaffTargetRev = staffTargets.reduce((sum, t) => sum + Number(t.targetRevenue), 0);
      sumStaffTargetNew = staffTargets.reduce((sum, t) => sum + Number(t.targetNewStudents), 0);
    }

    const targetConfigs = await prisma.systemConfig.findMany({
      where: {
        key: {
          in: [
            'TARGET_REVENUE_MONTHLY',
            'TARGET_NEW_STUDENTS_MONTHLY',
            'TARGET_REVENUE_TEACHER_MONTHLY',
            'TARGET_NEW_STUDENTS_TEACHER_MONTHLY',
          ],
        },
      },
    });

    const getCfgVal = (k: string, defaultVal: number) => {
      const found = targetConfigs.find((c) => c.key === k);
      return found ? Number(found.value) || defaultVal : defaultVal;
    };

    const isTeacherScope = Boolean(effectiveTeacherId);
    // If staff targets are configured, the center target is the aggregate of all staff targets!
    const monthlyTargetRev = sumStaffTargetRev > 0
      ? sumStaffTargetRev
      : (isTeacherScope ? getCfgVal('TARGET_REVENUE_TEACHER_MONTHLY', 30000000) : getCfgVal('TARGET_REVENUE_MONTHLY', 100000000));

    const monthlyTargetNew = sumStaffTargetNew > 0
      ? sumStaffTargetNew
      : (isTeacherScope ? getCfgVal('TARGET_NEW_STUDENTS_TEACHER_MONTHLY', 10) : getCfgVal('TARGET_NEW_STUDENTS_MONTHLY', 30));

    let periodTargetRevenue = monthlyTargetRev;
    let periodTargetNewStudents = monthlyTargetNew;

    if (period === 'day') {
      periodTargetRevenue = Math.round(monthlyTargetRev / 26);
      periodTargetNewStudents = Math.max(1, Math.round(monthlyTargetNew / 26));
    } else if (period === 'week') {
      periodTargetRevenue = Math.round(monthlyTargetRev / 4);
      periodTargetNewStudents = Math.max(1, Math.round(monthlyTargetNew / 4));
    } else if (period === 'year') {
      periodTargetRevenue = monthlyTargetRev * 12;
      periodTargetNewStudents = monthlyTargetNew * 12;
    } else if (period === 'custom') {
      const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
      periodTargetRevenue = Math.round((monthlyTargetRev / 30) * days);
      periodTargetNewStudents = Math.max(1, Math.round((monthlyTargetNew / 30) * days));
    }

    const revenueAchievementRate = periodTargetRevenue > 0
      ? Math.round((totalRevenueCurrent / periodTargetRevenue) * 100)
      : 100;
    const newStudentsAchievementRate = periodTargetNewStudents > 0
      ? Math.round((newStudentsCount / periodTargetNewStudents) * 100)
      : 100;

    // Build Staff Leaderboard (Bảng theo dõi tiến độ từng nhân viên)
    const staffLeaderboard = [];
    for (const staff of relevantStaff) {
      const st = staffTargets.find((t) => t.userId === staff.id);
      const staffTargetRev = st ? Number(st.targetRevenue) : 0;
      const staffTargetNew = st ? Number(st.targetNewStudents) : 0;

      // Actual revenue for this staff in period (match by createdById or cashierName)
      const staffOrders = currentOrders.filter(
        (o) => o.createdById === staff.id || (!o.createdById && o.cashierName === staff.fullName)
      );
      const staffActualRev = staffOrders.reduce((sum, o) => sum + Number(o.paidAmount), 0);

      // Actual new students for this staff in period:
      // 1) Unique students from paid POS orders containing COURSE/COMBO created by this staff
      const newStudentIds = new Set<string>();
      for (const o of staffOrders) {
        if (Number(o.paidAmount) > 0 && o.items.some((it) => it.itemType === 'COURSE' || it.itemType === 'COMBO')) {
          newStudentIds.add(o.studentId);
        }
      }

      // 2) For TEACHER: also include enrollments assigned to this teacher
      if (staff.role === 'TEACHER') {
        const teacherNewEnrs = await prisma.enrollment.findMany({
          where: {
            createdAt: { gte: start, lte: end },
            OR: [
              { assignedTeacherId: staff.id },
              { currentClass: { mainTeacherId: staff.id } },
            ],
          },
          select: { studentId: true },
        });
        teacherNewEnrs.forEach((e) => newStudentIds.add(e.studentId));
      } else if (staff.role === 'SALE') {
        // Also count leads converted by this Sale if they didn't create the POS order directly
        const convertedLeads = await prisma.lead.findMany({
          where: {
            assignedUserId: staff.id,
            status: 'CONVERTED',
            createdAt: { gte: start, lte: end },
          },
          select: { convertedStudentId: true },
        });
        convertedLeads.forEach((l) => {
          if (l.convertedStudentId) newStudentIds.add(l.convertedStudentId);
        });
      }

      const staffNewCount = newStudentIds.size;
      const revRate = staffTargetRev > 0 ? Math.round((staffActualRev / staffTargetRev) * 100) : 0;
      const newRate = staffTargetNew > 0 ? Math.round((staffNewCount / staffTargetNew) * 100) : 0;

      let overallRate = 0;
      if (staffTargetRev > 0 && staffTargetNew > 0) {
        overallRate = Math.round((revRate + newRate) / 2);
      } else if (staffTargetRev > 0) {
        overallRate = revRate;
      } else if (staffTargetNew > 0) {
        overallRate = newRate;
      }

      staffLeaderboard.push({
        userId: staff.id,
        fullName: staff.fullName,
        role: staff.role,
        branchName: staff.branch?.name,
        targetRevenue: staffTargetRev,
        actualRevenue: staffActualRev,
        revenueRate: revRate,
        targetNewStudents: staffTargetNew,
        actualNewStudents: staffNewCount,
        newStudentsRate: newRate,
        overallRate,
      });
    }

    staffLeaderboard.sort((a, b) => b.overallRate - a.overallRate);

    return res.json({
      success: true,
      data: {
        summary: {
          totalRevenue: totalRevenueCurrent,
          revenueGrowth: calcGrowth(totalRevenueCurrent, totalRevenuePrev),
          totalOrderValue: totalOrderValueCurrent,
          remainingDebt: totalDebtCurrent,
          paymentCollectionRate: totalOrderValueCurrent > 0 ? Math.round((totalRevenueCurrent / totalOrderValueCurrent) * 100) : 100,

          activeStudentsCount,
          activeEnrollmentsCount,

          completedStudentsCount,
          completedGrowth: calcGrowth(completedStudentsCount, completedStudentsPrev),
          onTimeLevelUpCount,

          newStudentsCount,
          newStudentsGrowth: calcGrowth(newStudentsCount, newStudentsPrev),

          targets: {
            periodTargetRevenue,
            monthlyTargetRevenue: monthlyTargetRev,
            revenueAchievementRate,
            revenueRemaining: Math.max(0, periodTargetRevenue - totalRevenueCurrent),

            periodTargetNewStudents,
            monthlyTargetNewStudents: monthlyTargetNew,
            newStudentsAchievementRate,
            newStudentsRemaining: Math.max(0, periodTargetNewStudents - newStudentsCount),
            isAggregatedFromStaff: sumStaffTargetRev > 0,
            assignedStaffCount: staffTargets.length,
          },
        },
        meta: {
          period,
          dateRangeFormatted: `${start.toLocaleDateString('vi-VN')} - ${end.toLocaleDateString('vi-VN')}`,
          selectedBranchId: effectiveBranchId || 'all',
          isTeacherScope: Boolean(effectiveTeacherId),
          teacherName: teacherUser ? teacherUser.fullName : null,
          role: authUser?.role || 'ADMIN',
        },
        trendData,
        branchBreakdown,
        staffLeaderboard,
        subjectBreakdown: [
          { name: 'Toán Trí Tuệ (SBR)', count: toanCount, revenue: toanRevenue },
          { name: 'Kỹ Năng Sống', count: kyNangCount, revenue: kyNangRevenue },
          { name: 'Sách & Học Phẩm', count: productCount, revenue: productRevenue },
        ],
        recentActivities: {
          orders: recentOrders,
          newStudents: recentNewStudentsList,
          completedEnrollments: completedEnrollments.slice(0, 5),
        },
        branches,
      },
    });
  } catch (error: any) {
    console.error('Error fetching dashboard metrics:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * PUT /api/dashboard/targets
 * Quick configuration of monthly revenue & new students target
 */
dashboardRouter.put('/targets', requireRoles('ADMIN', 'ACCOUNTANT', 'ACADEMIC_AFFAIRS'), async (req: Request, res: Response) => {
  try {
    const { targetRevenue, targetNewStudents, isTeacherTarget } = req.body;
    const revKey = isTeacherTarget ? 'TARGET_REVENUE_TEACHER_MONTHLY' : 'TARGET_REVENUE_MONTHLY';
    const newKey = isTeacherTarget ? 'TARGET_NEW_STUDENTS_TEACHER_MONTHLY' : 'TARGET_NEW_STUDENTS_MONTHLY';

    if (targetRevenue !== undefined) {
      const numRev = Number(targetRevenue);
      if (isNaN(numRev) || numRev < 0) {
        return res.status(400).json({ success: false, message: 'Chỉ tiêu doanh số phải là số dương hợp lệ' });
      }
      await prisma.systemConfig.upsert({
        where: { key: revKey },
        update: { value: String(numRev) },
        create: {
          key: revKey,
          value: String(numRev),
          category: 'PAYROLL',
          description: isTeacherTarget ? 'Chỉ tiêu doanh số tháng cho Giáo viên' : 'Chỉ tiêu doanh số tháng toàn trung tâm',
        },
      });
    }

    if (targetNewStudents !== undefined) {
      const numNew = Number(targetNewStudents);
      if (isNaN(numNew) || numNew < 0) {
        return res.status(400).json({ success: false, message: 'Chỉ tiêu học viên mới phải là số nguyên dương hợp lệ' });
      }
      await prisma.systemConfig.upsert({
        where: { key: newKey },
        update: { value: String(Math.floor(numNew)) },
        create: {
          key: newKey,
          value: String(Math.floor(numNew)),
          category: 'PAYROLL',
          description: isTeacherTarget ? 'Chỉ tiêu học viên mới tháng cho Giáo viên' : 'Chỉ tiêu học viên mới tháng toàn trung tâm',
        },
      });
    }

    return res.json({ success: true, message: 'Cập nhật chỉ tiêu kinh doanh & tuyển sinh thành công' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * GET /api/dashboard/staff-targets
 * Query monthly targets of staff for a given month/year/branch with center totals
 */
dashboardRouter.get('/staff-targets', async (req: Request, res: Response) => {
  try {
    const { month = new Date().getMonth() + 1, year = new Date().getFullYear(), branchId } = req.query;
    const m = Number(month);
    const y = Number(year);

    const staffWhere: any = { status: 'ACTIVE' };
    if (branchId && branchId !== 'all') {
      staffWhere.branchId = String(branchId);
    }

    const staffList = await prisma.user.findMany({
      where: staffWhere,
      select: {
        id: true,
        fullName: true,
        role: true,
        phone: true,
        branchId: true,
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ branchId: 'asc' }, { fullName: 'asc' }],
    });

    const staffIds = staffList.map((s) => s.id);
    const targets = await prisma.staffTarget.findMany({
      where: {
        month: m,
        year: y,
        userId: { in: staffIds },
      },
    });

    const targetMap = new Map<string, any>();
    targets.forEach((t) => targetMap.set(t.userId, t));

    let totalTargetRevenue = 0;
    let totalTargetNewStudents = 0;

    const data = staffList.map((s) => {
      const t = targetMap.get(s.id);
      const rev = t ? Number(t.targetRevenue) : 0;
      const newSt = t ? Number(t.targetNewStudents) : 0;
      totalTargetRevenue += rev;
      totalTargetNewStudents += newSt;

      return {
        userId: s.id,
        fullName: s.fullName,
        role: s.role,
        phone: s.phone,
        branchName: s.branch?.name,
        branchCode: s.branch?.code,
        targetRevenue: rev,
        targetNewStudents: newSt,
        note: t?.note || '',
      };
    });

    return res.json({
      success: true,
      data: {
        month: m,
        year: y,
        totalTargetRevenue,
        totalTargetNewStudents,
        staffCount: staffList.length,
        staffTargets: data,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * POST /api/dashboard/staff-targets/batch
 * Batch set or update monthly targets for multiple employees
 */
dashboardRouter.post('/staff-targets/batch', requireRoles('ADMIN', 'ACCOUNTANT', 'ACADEMIC_AFFAIRS'), async (req: Request, res: Response) => {
  try {
    const { month, year, targets } = req.body;
    const m = Number(month);
    const y = Number(year);

    if (!m || m < 1 || m > 12 || !y || y < 2000) {
      return res.status(400).json({ success: false, message: 'Tháng hoặc năm không hợp lệ' });
    }

    if (!Array.isArray(targets)) {
      return res.status(400).json({ success: false, message: 'Danh sách chỉ tiêu không hợp lệ' });
    }

    await prisma.$transaction(async (tx) => {
      for (const t of targets) {
        if (!t.userId) continue;
        const rev = Number(t.targetRevenue) || 0;
        const newSt = Number(t.targetNewStudents) || 0;

        await tx.staffTarget.upsert({
          where: {
            userId_month_year: {
              userId: t.userId,
              month: m,
              year: y,
            },
          },
          update: {
            targetRevenue: rev,
            targetNewStudents: Math.floor(newSt),
            note: t.note || null,
          },
          create: {
            userId: t.userId,
            month: m,
            year: y,
            targetRevenue: rev,
            targetNewStudents: Math.floor(newSt),
            note: t.note || null,
          },
        });
      }
    });

    return res.json({
      success: true,
      message: `Đã lưu chỉ tiêu cho ${targets.length} nhân sự tháng ${m}/${y} thành công!`,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});
